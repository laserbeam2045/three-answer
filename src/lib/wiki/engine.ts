/**
 * 黒ひげWiki一発: Wikipedia の記事の冒頭を黒塗りにし、刺す側が順番にリンクを1つずつ公開していく。
 * 刺される側（1人）は、公開されたリンクだけを手がかりに、公開ごとに1回、記事名を答える（パスもできる）。
 * - 当てたら: 刺される側は 200 − 10 × 公開数 − 20 × はずれの数（最低10点）。刺す側は自分が公開した数 × 10点。
 *   ただし最後に公開した人（ドボン）はその半分
 * - 30個公開しても当てられなければ（公開できるリンクが尽きても）: 刺される側は0点、刺す側は全員、公開した数 × 10点
 * - 記事の難しさで補正する（運の要素を減らすため）: 全ルームの記録から「この記事は何個目の公開で当てられるか」の見込みを出し、
 *   刺される側は「見込みより何個早く当てたか」で、刺す側はリンク1つあたりの点（5〜20点）で補正する。
 *   簡単すぎる・難しすぎる記事は出さず、1ゲームの中で人物とそれ以外の記事の割合をそろえる
 * - 参加者全員が、設定した回数ずつ刺される側になったらゲーム終了。合計点で順位を決める
 *   刺される側は、まだ刺される側になった回数がいちばん少ない人から、参加順に回す
 * - 途中参加: その回から刺す側に加わり、刺される側の番も設定した回数ぶん回ってくる（抜けて戻った人は、それまでの点と回数を引き継ぐ）
 * - 途中離脱: 抜けた人の残りの番は飛ばす。刺される側が抜けたら、その回は中止（得点なし。その人の回数にも数えない）
 */
import type { PresenceMap, RoomState, TimerState, WikiArticle, WikiGuessHint, WikiResult, WikiStats } from "../types";
import { isActive } from "../types";
import { EngineError } from "../errors";
import { isExpired } from "../time";
import {
  WIKI_ASKED_LIMIT,
  WIKI_BASE_EXPECTED,
  WIKI_DEFAULT_ROUNDS,
  WIKI_EASY_LIMIT,
  WIKI_HARD_LIMIT,
  WIKI_MISSED_EXTRA,
  WIKI_PRIOR_WEIGHT,
  WIKI_STATS_MIN_N,
  WIKI_FIRST_REVEAL_SECONDS,
  WIKI_GONE_MS,
  WIKI_GUESS_SECONDS,
  WIKI_MAX_PLAYERS,
  WIKI_MAX_REVEALS,
  WIKI_MIN_PLAYERS,
  wikiRevealerPoints,
  wikiRevealValue,
  WIKI_REVEAL_SECONDS,
  WIKI_ROUNDS_OPTIONS,
  wikiGuesserPoints,
} from "./constants";
import { isWikiCorrect } from "./text";

/** 記事の候補（サーバーが読み込んで渡す） */
export type WikiPool = readonly WikiArticle[];

export function normalizeWiki(state: RoomState): void {
  state.wikiPlayers ??= [];
  state.wikiTurns ??= {};
  state.wikiArticle ??= null;
  state.wikiRound ??= null;
  state.wikiResults ??= [];
  state.wikiScores ??= {};
  state.wikiUsedIds ??= [];
  state.wikiAskedIds ??= [];
  state.settings.wikiRounds ??= WIKI_DEFAULT_ROUNDS;
}

function requireHost(state: RoomState, token: string, message: string): void {
  if (token !== state.hostToken) throw new EngineError(message);
}

function stepTimer(seconds: number, now: number): TimerState {
  return { totalMs: seconds * 1000, revealMs: 0, elapsedBeforeResumeMs: 0, resumedAt: now, paused: false };
}

/** 記事の種類（人物／それ以外）。種類ごとに難しさの傾向が違うので、見込みの寄せ先と、出す割合をそろえるのに使う */
const kindOf = (a: WikiArticle): "person" | "other" => (a.person ? "person" : "other");

/**
 * これまでの記録から、記事ごとの難しさ（当てられるまでに公開される数）の見込みを出す。
 * 記録の少ない記事は、同じ種類の記事の平均に寄せる（記録が無ければ、その平均そのもの）
 */
export function wikiDifficultyModel(pool: WikiPool, stats: WikiStats | undefined) {
  const byId = new Map(pool.map((a) => [a.id, a]));
  let n = 0;
  let sum = 0;
  const kind = { person: { n: 0, sum: 0 }, other: { n: 0, sum: 0 } };
  for (const [id, st] of Object.entries(stats ?? {})) {
    const a = byId.get(Number(id));
    if (!a || !(st.n > 0)) continue;
    n += st.n;
    sum += st.sum;
    kind[kindOf(a)].n += st.n;
    kind[kindOf(a)].sum += st.sum;
  }
  const w = WIKI_PRIOR_WEIGHT;
  const baseline = (w * WIKI_BASE_EXPECTED + sum) / (w + n);
  const kindBase = {
    person: (w * baseline + kind.person.sum) / (w + kind.person.n),
    other: (w * baseline + kind.other.sum) / (w + kind.other.n),
  };
  return {
    baseline,
    /** 記録の数（出す記事を難しさで絞るかどうかの判断に使う） */
    count: (a: WikiArticle) => stats?.[a.id]?.n ?? 0,
    expected: (a: WikiArticle) => {
      const st = stats?.[a.id];
      return (w * kindBase[kindOf(a)] + (st?.sum ?? 0)) / (w + (st?.n ?? 0));
    },
  };
}
type DifficultyModel = ReturnType<typeof wikiDifficultyModel>;

/**
 * このゲームでまだ出していない記事を1つ選ぶ。
 * - 記録が十分にあって、簡単すぎる・難しすぎると分かった記事は出さない
 * - このゲームで出した記事の、人物とそれ以外の割合が、候補全体の割合に近づくように種類を選ぶ
 * - このルームで一度も出していない記事を優先する
 */
function pickArticle(state: RoomState, pool: WikiPool, model: DifficultyModel, random: () => number): WikiArticle {
  const used = new Set(state.wikiUsedIds);
  let cands = pool.filter((a) => !used.has(a.id) && a.links.length > 0);
  if (cands.length === 0) throw new EngineError("出題できる記事がもうありません");
  const fair = cands.filter((a) => {
    if (model.count(a) < WIKI_STATS_MIN_N) return true;
    const e = model.expected(a);
    return e >= WIKI_EASY_LIMIT && e <= WIKI_HARD_LIMIT;
  });
  if (fair.length > 0) cands = fair;
  const personShare = pool.filter((a) => a.person).length / pool.length;
  const byId = new Map(pool.map((a) => [a.id, a]));
  const usedArticles = state.wikiUsedIds!.map((id) => byId.get(id)).filter((a): a is WikiArticle => !!a);
  const usedPerson = usedArticles.filter((a) => a.person).length;
  const want = (usedPerson + 0.5) / (usedArticles.length + 1) < personShare ? "person" : "other";
  const ofKind = cands.filter((a) => kindOf(a) === want);
  if (ofKind.length > 0) cands = ofKind;
  const askedAt = new Map(state.wikiAskedIds!.map((id, i) => [id, i]));
  const fresh = cands.filter((a) => !askedAt.has(a.id));
  if (fresh.length > 0) return fresh[Math.floor(random() * fresh.length)];
  return cands.reduce((a, b) => (askedAt.get(b.id)! < askedAt.get(a.id)! ? b : a));
}

function roundsSetting(state: RoomState): number {
  return state.settings.wikiRounds ?? WIKI_DEFAULT_ROUNDS;
}

/**
 * 次に刺される側になる人。設定した回数に届いていない人のうち、回数がいちばん少ない人を、
 * 前回の刺される側の次から参加順にたどって選ぶ。いなければ null（ゲーム終了）
 */
function nextGuesser(state: RoomState): string | null {
  const players = state.wikiPlayers!;
  const turns = state.wikiTurns!;
  const rounds = roundsSetting(state);
  const waiting = players.filter((t) => (turns[t] ?? 0) < rounds);
  if (waiting.length === 0) return null;
  const min = Math.min(...waiting.map((t) => turns[t] ?? 0));
  const last = state.wikiResults!.at(-1)?.guesser;
  const from = last ? players.indexOf(last) + 1 : 0;
  const rotated = [...players.slice(from), ...players.slice(0, from)];
  return rotated.find((t) => (turns[t] ?? 0) === min && waiting.includes(t)) ?? null;
}

/** 残りの刺される側の番の数（出題中の回を含む） */
export function wikiRemainingTurns(state: RoomState): number {
  const rounds = roundsSetting(state);
  const turns = state.wikiTurns ?? {};
  return (state.wikiPlayers ?? []).reduce((n, t) => n + Math.max(0, rounds - (turns[t] ?? 0)), 0);
}

/** このゲームの出題数の見込み（これまでに終わった回 ＋ 残りの番） */
export function wikiTotalTurns(state: RoomState): number {
  if (state.phase === "lobby") return 0;
  return (state.wikiResults ?? []).length + wikiRemainingTurns(state);
}

/** 次の出題を始める。刺される側になる人が残っていなければ false */
function startRound(state: RoomState, pool: WikiPool, stats: WikiStats | undefined, now: number, random: () => number): boolean {
  const players = state.wikiPlayers!;
  if (players.length < WIKI_MIN_PLAYERS) return false;
  const guesser = nextGuesser(state);
  if (!guesser) return false;
  // 刺す側は、刺される側の次の人から参加順に
  const at = players.indexOf(guesser);
  const revealers = [...players.slice(at + 1), ...players.slice(0, at)];
  const model = wikiDifficultyModel(pool, stats);
  const article = pickArticle(state, pool, model, random);
  state.wikiUsedIds = [...state.wikiUsedIds!, article.id];
  state.wikiAskedIds = [...state.wikiAskedIds!.filter((id) => id !== article.id), article.id].slice(-WIKI_ASKED_LIMIT);
  state.wikiArticle = article;
  state.wikiRound = {
    guesser,
    revealers,
    turn: 0,
    step: "reveal",
    revealed: [],
    guesses: [],
    // 画面に出す値（小数1桁）と同じ値で点を計算するよう、ここで丸めておく
    expected: Math.round(model.expected(article) * 10) / 10,
    baseline: Math.round(model.baseline * 10) / 10,
  };
  state.phase = "question";
  state.timer = stepTimer(WIKI_FIRST_REVEAL_SECONDS, now);
  state.pausedRoles = [];
  return true;
}

/** 公開できる残りのリンクの数 */
export function wikiRemaining(state: RoomState): number {
  const a = state.wikiArticle;
  const r = state.wikiRound;
  if (!a || !r) return 0;
  return Math.min(a.links.length, WIKI_MAX_REVEALS) - r.revealed.length;
}

/** この回の記事の難しさ（記録の無かったころの回は、補正なし） */
export function wikiRoundDifficulty(r: { expected?: number; baseline?: number }) {
  return { expected: r.expected ?? WIKI_BASE_EXPECTED, baseline: r.baseline ?? WIKI_BASE_EXPECTED };
}

/**
 * まだ記録（WikiStats）に書いていない回を取り出し、書き込み済みにする。サーバーが取り出した分を保存する。
 * 中止した回は記録しない。当てられなかった回は、公開された数 + WIKI_MISSED_EXTRA として記録する
 */
export function takeWikiStatsPending(state: RoomState): { id: number; value: number }[] {
  const results = state.wikiResults ?? [];
  const from = state.wikiStatsDone ?? 0;
  state.wikiStatsDone = results.length;
  if (from >= results.length) return [];
  return results
    .slice(from)
    .filter((r) => r.status !== "cancelled")
    .map((r) => ({ id: r.articleId, value: r.status === "correct" ? r.revealedCount : r.revealedCount + WIKI_MISSED_EXTRA }));
}

function finishRound(state: RoomState, status: WikiResult["status"]): void {
  const a = state.wikiArticle;
  const r = state.wikiRound;
  if (!a || !r) return;
  const reveals: Record<string, number> = {};
  for (const t of r.revealers) reveals[t] = 0;
  for (const x of r.revealed) reveals[x.by] = (reveals[x.by] ?? 0) + 1;
  const dobon = status === "correct" ? (r.revealed[r.revealed.length - 1]?.by ?? null) : null;
  const misses = r.guesses.filter((g) => !g.correct && !g.pass).length;
  const d = wikiRoundDifficulty(r);
  const value = wikiRevealValue(d);
  const points: Record<string, number> = {};
  if (status !== "cancelled") {
    points[r.guesser] = status === "correct" ? wikiGuesserPoints(r.revealed.length, misses, d) : 0;
    for (const [t, n] of Object.entries(reveals)) points[t] = wikiRevealerPoints(n, t === dobon, value);
  }
  const scores = { ...state.wikiScores! };
  for (const [t, p] of Object.entries(points)) scores[t] = (scores[t] ?? 0) + p;
  state.wikiScores = scores;
  if (status !== "cancelled") state.wikiTurns = { ...state.wikiTurns!, [r.guesser]: (state.wikiTurns![r.guesser] ?? 0) + 1 };
  state.wikiResults = [
    ...state.wikiResults!,
    {
      qIndex: state.qIndex,
      articleId: a.id,
      title: a.title,
      guesser: r.guesser,
      revealedCount: r.revealed.length,
      status,
      dobon,
      points,
      reveals,
      misses,
      expected: d.expected,
      baseline: d.baseline,
      value,
    },
  ];
  state.phase = "judging";
  state.timer = null;
  state.pausedRoles = [];
}

/** 最終順位（得点の高い順。同点は同じ順位） */
export function wikiRanking(state: RoomState): { token: string; score: number; rank: number }[] {
  const scores = state.wikiScores ?? {};
  const list = Object.entries(scores)
    .map(([token, score]) => ({ token, score }))
    .sort((a, b) => b.score - a.score);
  return list.map((x) => ({ ...x, rank: list.findIndex((y) => y.score === x.score) + 1 }));
}

function finishGame(state: RoomState, now: number): void {
  const played = (state.wikiResults ?? []).some((r) => r.status !== "cancelled");
  if (!played) {
    resetToLobby(state);
    return;
  }
  state.phase = "results";
  state.timer = null;
  state.wikiRound = null;
  state.wikiArticle = null;
  const ranking = wikiRanking(state).map((x) => ({ name: state.clients[x.token]?.name ?? "（退出した人）", score: x.score }));
  state.gameRecords.push({
    mode: "wiki",
    setId: "wiki",
    score: ranking[0]?.score ?? 0,
    total: state.wikiResults!.length,
    finishedAt: now,
    ranking,
  });
}

function resetToLobby(state: RoomState): void {
  state.phase = "lobby";
  state.qIndex = 0;
  state.timer = null;
  state.pausedRoles = [];
  state.wikiTurns = {};
  state.wikiArticle = null;
  state.wikiRound = null;
  state.wikiResults = [];
  state.wikiStatsDone = 0;
  state.wikiScores = {};
  state.wikiUsedIds = [];
}

/** 参加者を外す。刺される側なら、その回は中止。2人より少なくなったらゲームを終える */
function removePlayer(state: RoomState, target: string, now: number): void {
  if (!state.wikiPlayers!.includes(target)) return;
  state.wikiPlayers = state.wikiPlayers!.filter((t) => t !== target);
  const r = state.wikiRound;
  if (state.phase === "question" && r) {
    if (r.guesser === target) {
      finishRound(state, "cancelled");
    } else {
      const i = r.revealers.indexOf(target);
      if (i >= 0) {
        const wasTurn = r.step === "reveal" && i === r.turn;
        r.revealers = r.revealers.filter((t) => t !== target);
        if (r.revealers.length === 0) {
          finishRound(state, "cancelled");
        } else {
          if (i < r.turn) r.turn--;
          if (r.turn >= r.revealers.length) r.turn = 0;
          // 公開する番の人が抜けたら、次の人の持ち時間を最初から
          if (wasTurn) state.timer = stepTimer(WIKI_REVEAL_SECONDS, now);
        }
      }
    }
  }
  if (state.phase !== "lobby" && state.phase !== "results" && state.wikiPlayers.length < WIKI_MIN_PLAYERS) {
    if (state.phase === "question") finishRound(state, "cancelled");
    finishGame(state, now);
  }
}

function reveal(state: RoomState, by: string, link: number, now: number, auto: boolean): void {
  const r = state.wikiRound!;
  r.revealed = [...r.revealed, auto ? { link, by, auto: true } : { link, by }];
  r.step = "guess";
  state.timer = stepTimer(WIKI_GUESS_SECONDS, now);
}

/** はずれ・パスのあと: 公開の上限か、公開できるリンクが尽きたら終わり。そうでなければ次の人が公開する */
function afterMiss(state: RoomState, now: number): void {
  const r = state.wikiRound!;
  if (wikiRemaining(state) <= 0) {
    finishRound(state, "missed");
    return;
  }
  r.turn = (r.turn + 1) % r.revealers.length;
  r.step = "reveal";
  state.timer = stepTimer(WIKI_REVEAL_SECONDS, now);
}

function unrevealedLinks(state: RoomState): number[] {
  const a = state.wikiArticle!;
  const done = new Set(state.wikiRound!.revealed.map((x) => x.link));
  return a.links.map((_, i) => i).filter((i) => !done.has(i));
}

/** 遅延遷移: いなくなった参加者を外す。時間切れなら、ランダムなリンクを公開する／パスにする */
export function wikiTick(state: RoomState, presence: PresenceMap, now: number, random: () => number = Math.random): boolean {
  normalizeWiki(state);
  let changed = false;
  if (state.phase === "question" || state.phase === "judging") {
    for (const t of state.wikiPlayers!.filter((t) => {
      const p = presence[t];
      return !p || now - p.lastSeen > WIKI_GONE_MS;
    })) {
      removePlayer(state, t, now);
      changed = true;
    }
  }
  const r = state.wikiRound;
  if (state.phase !== "question" || !state.timer || !r || !isExpired(state.timer, now)) return changed;
  if (r.step === "reveal") {
    const left = unrevealedLinks(state);
    if (left.length === 0) finishRound(state, "missed");
    else reveal(state, r.revealers[r.turn], left[Math.floor(random() * left.length)], now, true);
  } else {
    r.guesses = [...r.guesses, { text: "", correct: false, pass: true, at: r.revealed.length }];
    afterMiss(state, now);
  }
  return true;
}

export function wikiStart(
  state: RoomState,
  token: string,
  presence: PresenceMap,
  now: number,
  pool: WikiPool | undefined,
  stats?: WikiStats,
  random: () => number = Math.random
): void {
  if (state.phase !== "lobby") throw new EngineError("すでに開始しています");
  requireHost(state, token, "ルーム作成者のみゲームを開始できます");
  const players = state.wikiPlayers!;
  if (players.length < WIKI_MIN_PLAYERS) throw new EngineError(`${WIKI_MIN_PLAYERS}人以上で遊べます`);
  if (players.length > WIKI_MAX_PLAYERS) throw new EngineError(`${WIKI_MAX_PLAYERS}人までで遊べます`);
  if (!pool || pool.length === 0) throw new EngineError("記事を読み込めませんでした。もう一度お試しください");
  for (const t of players) {
    if (!isActive(presence[t], now)) throw new EngineError(`${state.clients[t]?.name ?? "参加者"}さんが席を離れています`);
  }
  state.wikiTurns = {};
  state.wikiScores = Object.fromEntries(players.map((t) => [t, 0]));
  state.wikiResults = [];
  state.wikiStatsDone = 0;
  state.wikiUsedIds = [];
  state.qIndex = 0;
  if (!startRound(state, pool, stats, now, random)) resetToLobby(state);
}

export function wikiNext(
  state: RoomState,
  token: string,
  now: number,
  pool: WikiPool | undefined,
  stats?: WikiStats,
  random: () => number = Math.random
): void {
  if (state.phase !== "judging") throw new EngineError("答え合わせの画面ではありません");
  requireHost(state, token, "次へ進めるのはルーム作成者のみです");
  if (wikiRemainingTurns(state) === 0 || state.wikiPlayers!.length < WIKI_MIN_PLAYERS) {
    finishGame(state, now);
    return;
  }
  if (!pool || pool.length === 0) throw new EngineError("記事を読み込めませんでした。もう一度お試しください");
  state.qIndex += 1;
  if (!startRound(state, pool, stats, now, random)) finishGame(state, now);
}

export function wikiBackToLobby(state: RoomState, token: string): void {
  if (state.phase !== "results" && token !== state.hostToken)
    throw new EngineError("ゲームの途中で終われるのはルーム作成者のみです");
  if (state.phase === "results" && !state.wikiPlayers!.includes(token) && token !== state.hostToken)
    throw new EngineError("参加者またはホストのみ操作できます");
  resetToLobby(state);
}

export function wikiJoin(state: RoomState, token: string): void {
  if (state.wikiPlayers!.includes(token)) return;
  if (state.wikiPlayers!.length >= WIKI_MAX_PLAYERS) throw new EngineError(`参加できるのは${WIKI_MAX_PLAYERS}人までです`);
  state.wikiPlayers = [...state.wikiPlayers!, token];
  if (state.phase === "question" || state.phase === "judging") {
    // 途中参加: 点数は0から（抜けて戻った人は引き継ぐ）。出題中なら、その回から刺す側の最後に加わる
    state.wikiScores = { [token]: 0, ...state.wikiScores! };
    const r = state.wikiRound;
    if (state.phase === "question" && r && r.guesser !== token && !r.revealers.includes(token)) r.revealers = [...r.revealers, token];
  }
}

export function wikiLeave(state: RoomState, token: string, now: number): void {
  removePlayer(state, token, now);
}

export function wikiKick(state: RoomState, token: string, target: string | null, now: number): void {
  requireHost(state, token, "参加者を外せるのはルーム作成者のみです");
  if (target) removePlayer(state, target, now);
}

function currentRound(state: RoomState) {
  const r = state.wikiRound;
  if (state.phase !== "question" || !r || !state.wikiArticle) throw new EngineError("出題中ではありません");
  return r;
}

export function wikiReveal(state: RoomState, token: string, link: number, now: number): void {
  const r = currentRound(state);
  if (r.step !== "reveal") throw new EngineError("刺される側が答えるのを待っています");
  if (r.revealers[r.turn] !== token) throw new EngineError("あなたの番ではありません");
  if (!Number.isInteger(link) || link < 0 || link >= state.wikiArticle!.links.length)
    throw new EngineError("そのリンクは選べません");
  if (r.revealed.some((x) => x.link === link)) throw new EngineError("そのリンクはもう公開されています");
  reveal(state, token, link, now, false);
}

/** 答えの入力を整える（前後の空白を除き、60文字まで） */
export function cleanWikiGuess(text: unknown): string {
  return String(text ?? "").trim().slice(0, 60);
}

/**
 * 手元の照合では一致せず、AI の表記ゆれ判定に回す答えなら、その記事。
 * 刺される側が答える番で、入力があり、手元の照合で不正解のときだけ
 */
export function wikiGuessNeedingAi(state: RoomState, token: string, input: string): WikiArticle | null {
  const r = state.wikiRound;
  const a = state.wikiArticle;
  if (state.mode !== "wiki" || state.phase !== "question" || !r || !a) return null;
  if (r.guesser !== token || r.step !== "guess" || !input) return null;
  return isWikiCorrect(a, input) ? null : a;
}

export function wikiGuess(state: RoomState, token: string, text: string, now: number, hint?: WikiGuessHint): void {
  const r = currentRound(state);
  if (r.guesser !== token) throw new EngineError("答えるのは刺される側の人です");
  if (r.step !== "guess") throw new EngineError("リンクが公開されるのを待っています");
  const t = cleanWikiGuess(text);
  if (!t) throw new EngineError("記事名を入力してください");
  const local = isWikiCorrect(state.wikiArticle!, t);
  // サーバーが AI で正解と判定しておいた答え（同じ出題・同じ入力のときだけ）
  const ai = !local && !!hint && hint.qIndex === state.qIndex && hint.text === t;
  const correct = local || ai;
  r.guesses = [...r.guesses, { text: t, correct, at: r.revealed.length, ...(ai ? { ai: true } : {}) }];
  if (correct) finishRound(state, "correct");
  else afterMiss(state, now);
}

export function wikiPass(state: RoomState, token: string, now: number): void {
  const r = currentRound(state);
  if (r.guesser !== token) throw new EngineError("パスできるのは刺される側の人です");
  if (r.step !== "guess") throw new EngineError("リンクが公開されるのを待っています");
  r.guesses = [...r.guesses, { text: "", correct: false, pass: true, at: r.revealed.length }];
  afterMiss(state, now);
}

export function setWikiRounds(state: RoomState, token: string, rounds: number): void {
  if (state.phase !== "lobby") throw new EngineError("ロビーでのみ変更できます");
  requireHost(state, token, "回数はルーム作成者のみ変更できます");
  if (!WIKI_ROUNDS_OPTIONS.includes(rounds)) throw new EngineError("不正な回数です");
  state.settings.wikiRounds = rounds;
}
