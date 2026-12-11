import type {
  BomberMiss,
  BomberSet,
  BomberSlot,
  BomberView,
  PresenceMap,
  QuestionSet,
  RedactedState,
  RevealedQuestion,
  Role,
  RoomState,
  SeatView,
} from "./types";
import { ROLES, isActive } from "./types";
import { normalizeRoom, roleOf } from "./engine";
import { allBomberSets as defaultAllBomberSets, getBomberSet as defaultGetBomberSet } from "./sets";
import { maxBomberPoints, nextPlayer, roundPoints, totalBomberPoints } from "./bomber/engine";
import { BOMBER_SLOTS } from "./bomber/match";
import type { MojiResult, MojiRevealed, MojiView } from "./types";
import { MOJI_GAME_LENGTH, MOJI_MAX_PLAYERS, MOJI_MIN_PLAYERS, mojiDoneCount, mojiScore } from "./moji/engine";
import { readingChars } from "./moji/kana";
import { publicIdOf } from "./publicId";
import type { WikiArticle, WikiReveal, WikiResult, WikiToken, WikiView } from "./types";
import {
  WIKI_DEFAULT_ROUNDS,
  WIKI_MAX_PLAYERS,
  WIKI_MAX_REVEALS,
  WIKI_MIN_PLAYERS,
  WIKI_MISS_PENALTY,
  wikiRevealValue,
  wikiUrl,
} from "./wiki/constants";
import { wikiRanking, wikiRemaining, wikiRemainingTurns, wikiRoundDifficulty, wikiTotalTurns } from "./wiki/engine";
import { wikiTokens } from "./wiki/text";
import type { DrawView } from "./types";
import { DRAW_DEFAULT_SECONDS, DRAW_MAX_PLAYERS, DRAW_MIN_PLAYERS } from "./draw/constants";
import { drawCurrentPrompt, drawRanking } from "./draw/engine";
import type { ShiriView } from "./types";
import { SHIRI_DEFAULT_LAPS, SHIRI_DEFAULT_SECONDS, SHIRI_MAX_PLAYERS, SHIRI_MIN_PLAYERS, SHIRI_START_WORD } from "./shiri/constants";
import { shiriChain, shiriDrawer } from "./shiri/engine";

/**
 * 判定・結果画面で見せる正解の数の上限。ひみつ道具（3,000個以上）のように答えが多い問題で
 * 全部を送ると画面も通信も重くなるので、誰かが答えた正解と、データの先頭（有名なもの）だけを返す。
 */
export const BOMBER_REVEAL_LIMIT = 150;

function reveal(set: QuestionSet, qIndex: number): RevealedQuestion {
  const q = set.questions[qIndex];
  return {
    q: q.q,
    qLength: q.q.length,
    answerDisplay: q.answerDisplay,
    answerReading: q.answerReading,
    required: q.required,
    explanation: q.explanation,
  };
}

export function redact(
  state: RoomState,
  presence: PresenceMap,
  token: string,
  now: number,
  getSet: (id: string) => QuestionSet | undefined,
  allSets: () => QuestionSet[],
  spectatorReveal: boolean,
  getBomberSet: (id: string) => BomberSet | undefined = defaultGetBomberSet,
  allBomberSets: () => BomberSet[] = defaultAllBomberSets
): RedactedState {
  normalizeRoom(state);
  const myRole = roleOf(state, token);
  const isBomber = state.mode === "bomber";
  const isMoji = state.mode === "moji";
  const isWiki = state.mode === "wiki";
  // set はスリーアンサーのセット。ファイブボンバー中は undefined になり、手札などは返らない
  const set = state.setId && state.mode === "three" ? getSet(state.setId) : undefined;
  const bomberSet = state.setId && isBomber ? getBomberSet(state.setId) : undefined;
  const isSpectator = myRole === null;

  const seats: SeatView[] = ROLES.map((role) => {
    const t = state.seats[role] ?? null;
    return {
      role,
      id: t ? publicIdOf(t) : null,
      name: t ? (state.clients[t]?.name ?? null) : null,
      active: t ? isActive(presence[t], now) : false,
      locked: state.phase === "question" ? state.answers[role].locked : false,
    };
  });

  // ファイブボンバーでは参加者、スリーアンサーでは着席者以外が観戦者
  const seatTokens = new Set<string | undefined>(
    isBomber
      ? state.bomberPlayers
      : isMoji
        ? (state.mojiPlayers ?? [])
        : isWiki
          ? (state.wikiPlayers ?? [])
          : state.mode === "draw"
            ? (state.drawPlayers ?? [])
            : state.mode === "shiri"
              ? (state.shiriPlayers ?? [])
              : Object.values(state.seats)
  );
  const spectators = Object.entries(state.clients)
    .filter(([t]) => !seatTokens.has(t))
    .map(([t, c]) => ({ name: c.name, active: isActive(presence[t], now) }))
    .filter((s) => s.active); // 表示は現在アクティブな観戦者のみ

  const judged =
    state.phase === "judging" && set
      ? {
          result: state.results.find((r) => r.qIndex === state.qIndex)!,
          question: reveal(set, state.qIndex),
        }
      : null;

  const isResults = state.phase === "results";
  const showAllHands = set && (isResults || (isSpectator && spectatorReveal));

  return {
    v: state.v,
    roomId: state.roomId,
    phase: state.phase,
    you: {
      token,
      name: state.clients[token]?.name ?? "",
      role: myRole,
      isHost: token === state.hostToken,
    },
    hostName: state.clients[state.hostToken]?.name ?? null,
    seats,
    spectators,
    setId: state.setId,
    setMeta: allSets().map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      played: state.playedSetIds.includes(s.id),
    })),
    playedSetIds: state.playedSetIds,
    gameRecords: state.gameRecords,
    qIndex: state.qIndex,
    timer: state.timer,
    pausedRoles: state.pausedRoles,
    question:
      state.phase === "question" && isMoji && state.mojiCurrent
        ? { q: state.mojiCurrent.q, qLength: state.mojiCurrent.q.length }
        : state.phase === "question" && (set || bomberSet)
        ? {
            q: (set ?? bomberSet)!.questions[state.qIndex].q,
            qLength: (set ?? bomberSet)!.questions[state.qIndex].q.length,
          }
        : null,
    judged,
    myHand: myRole && set ? set.hands[myRole] : null,
    mySelection: myRole && state.phase === "question" ? state.answers[myRole] : null,
    allHands: showAllHands ? set.hands : null,
    history:
      isResults && set
        ? state.results
            .slice()
            .sort((a, b) => a.qIndex - b.qIndex)
            .map((r) => ({ result: r, question: reveal(set, r.qIndex) }))
        : null,
    score: isResults && !isBomber ? state.results.filter((r) => r.correct).length : null,
    settings: state.settings,
    mode: state.mode,
    questionCount: isWiki ? wikiTotalTurns(state) : isMoji ? MOJI_GAME_LENGTH : ((isBomber ? bomberSet?.questions.length : set?.questions.length) ?? (isBomber ? 10 : 20)),
    bomber: bomberView(state, presence, token, now, bomberSet, allBomberSets),
    moji: mojiView(state, presence, token, now),
    wiki: wikiView(state, presence, token, now),
    draw: drawView(state, presence, token, now),
    shiri: shiriView(state, presence, token, now),
  };
}

/** 絵しりとりの画面用の状態。描いたもの（言葉）は答え合わせ（結果）まで誰にも見せない */
function shiriView(state: RoomState, presence: PresenceMap, token: string, now: number): ShiriView {
  const nameOf = (t: string) => state.clients[t]?.name ?? "（退出した人）";
  const players = state.shiriPlayers ?? [];
  const g = state.shiriGame ?? null;
  const playing = state.phase === "question" && !!g;
  const drawer = playing ? shiriDrawer(state) : null;
  const person = (t: string) => ({ id: publicIdOf(t), name: nameOf(t), isYou: t === token });
  const upcoming: ShiriView["upcoming"] = [];
  if (playing && g && g.order.length > 0) {
    const left = g.totalTurns - g.turns.length - 1;
    for (let i = 1; i <= Math.min(5, left, g.order.length); i++) upcoming.push(person(g.order[(g.pos + i) % g.order.length]));
  }
  const results = state.phase === "results" && !!g;
  const chain = results && g ? shiriChain(g, token) : null;
  return {
    players: players.map((t) => ({ ...person(t), active: isActive(presence[t], now) })),
    isPlayer: players.includes(token),
    minPlayers: SHIRI_MIN_PLAYERS,
    maxPlayers: SHIRI_MAX_PLAYERS,
    seconds: state.settings.shiriSeconds ?? SHIRI_DEFAULT_SECONDS,
    laps: state.settings.shiriLaps ?? SHIRI_DEFAULT_LAPS,
    game: g && (state.phase === "question" || state.phase === "results") ? g.game : null,
    startWord: SHIRI_START_WORD,
    turn: g?.turns.length ?? 0,
    totalTurns: g?.totalTurns ?? 0,
    drawer: drawer ? person(drawer) : null,
    upcoming,
    pictures: g?.turns.filter((t) => t.word !== null).length ?? 0,
    history: playing && g ? g.turns.map((t, turn) => ({ turn, name: t.name, skipped: t.word === null })) : [],
    chain: chain?.chain ?? null,
    score: chain ? { linked: chain.linked, links: chain.links } : null,
  };
}

/** お絵描きレースの画面用の状態。お題は本人の今のお題だけを返す（ほかの人の進み具合は数だけ） */
function drawView(state: RoomState, presence: PresenceMap, token: string, now: number): DrawView {
  const nameOf = (t: string) => state.clients[t]?.name ?? "（退出した人）";
  const players = state.drawPlayers ?? [];
  const race = state.drawRace ?? null;
  const progress = race?.progress ?? {};
  const mineP = progress[token];
  const racing = state.phase === "question" && !!race;
  let mine: DrawView["mine"] = null;
  if (racing && mineP && players.includes(token)) {
    const prompt = drawCurrentPrompt(state, token);
    mine = {
      index: mineP.index,
      prompt: prompt?.display ?? "",
      cleared: mineP.cleared,
      passes: mineP.passes,
      finished: !prompt,
    };
  }
  return {
    players: players.map((t) => ({
      id: publicIdOf(t),
      name: nameOf(t),
      active: isActive(presence[t], now),
      isYou: t === token,
      cleared: progress[t]?.cleared ?? 0,
    })),
    isPlayer: players.includes(token),
    minPlayers: DRAW_MIN_PLAYERS,
    maxPlayers: DRAW_MAX_PLAYERS,
    seconds: state.settings.drawSeconds ?? DRAW_DEFAULT_SECONDS,
    mine,
    ranking:
      state.phase === "results" && race
        ? drawRanking(state).map((x) => ({
            id: publicIdOf(x.token),
            name: nameOf(x.token),
            isYou: x.token === token,
            cleared: x.cleared,
            passes: x.passes,
            rank: x.rank,
          }))
        : null,
    game: race && (state.phase === "question" || state.phase === "results") ? race.game : null,
  };
}

/**
 * 記事の文章を見せる形にする。all = 全文を見せる（刺す側・答え合わせ）。
 * そうでなければ、公開されたリンクの文字だけを送り、ほかは長さだけにする
 */
function wikiTokenView(article: WikiArticle, revealed: WikiReveal[], all: boolean, nameOf: (t: string) => string): WikiToken[] {
  const opened = new Map(revealed.map((r, i) => [r.link, { by: nameOf(r.by), order: i + 1 }]));
  return wikiTokens(article).map((tk): WikiToken => {
    const n = [...tk.t].length;
    if (tk.k === "p") return tk;
    if (tk.k === "m") return all ? { k: "m", n, t: tk.t } : { k: "m", n };
    const o = opened.get(tk.i);
    if (o) return { k: "l", i: tk.i, n, t: tk.t, by: o.by, order: o.order };
    return all ? { k: "l", i: tk.i, n, t: tk.t } : { k: "l", i: tk.i, n };
  });
}

/**
 * 黒ひげWiki一発の画面用の状態。出題中は、刺す側にだけ全文を返す。
 * 刺される側と観戦者には、公開されたリンク以外の文字も記事名も返さない
 */
/** 記事の難しさ（小数1桁）と、刺す側のリンク1つあたりの得点 */
function roundDifficultyView(r: { expected?: number; baseline?: number }) {
  const d = wikiRoundDifficulty(r);
  return {
    expected: Math.round(d.expected * 10) / 10,
    baseline: Math.round(d.baseline * 10) / 10,
    revealValue: wikiRevealValue(d),
  };
}

function wikiView(state: RoomState, presence: PresenceMap, token: string, now: number): WikiView {
  const nameOf = (t: string) => state.clients[t]?.name ?? "（退出した人）";
  const players = state.wikiPlayers ?? [];
  const scores = state.wikiScores ?? {};
  const article = state.wikiArticle ?? null;
  const r = state.wikiRound ?? null;
  const results = state.wikiResults ?? [];

  let round: WikiView["round"] = null;
  if (state.phase === "question" && article && r) {
    const seeAll = r.revealers.includes(token);
    const counts = new Map<string, number>();
    for (const x of r.revealed) counts.set(x.by, (counts.get(x.by) ?? 0) + 1);
    const actor = r.step === "reveal" ? r.revealers[r.turn] : r.guesser;
    const ordered = [...r.revealers.slice(r.turn), ...r.revealers.slice(0, r.turn)];
    round = {
      guesserId: publicIdOf(r.guesser),
      guesserName: nameOf(r.guesser),
      isGuesser: r.guesser === token,
      seeAll,
      step: r.step,
      actorName: nameOf(actor),
      isYourTurn: actor === token,
      revealers: ordered.map((t) => ({
        name: nameOf(t),
        isYou: t === token,
        reveals: counts.get(t) ?? 0,
        current: r.step === "reveal" && t === actor,
      })),
      revealedCount: r.revealed.length,
      remaining: wikiRemaining(state),
      tokens: wikiTokenView(article, r.revealed, seeAll, nameOf),
      guesses: r.guesses,
      lastLink: r.revealed[r.revealed.length - 1]?.link ?? null,
      ...roundDifficultyView(r),
    };
  }

  const last: WikiResult | undefined = results[results.length - 1];
  let judged: WikiView["judged"] = null;
  if (state.phase === "judging" && article && r && last && last.qIndex === state.qIndex) {
    const roles = [r.guesser, ...Object.keys(last.reveals).filter((t) => t !== r.guesser)];
    judged = {
      qIndex: last.qIndex,
      title: article.title,
      url: wikiUrl(article.title),
      status: last.status,
      guesserName: nameOf(last.guesser),
      guesserIsYou: last.guesser === token,
      dobonName: last.dobon ? nameOf(last.dobon) : null,
      dobonIsYou: !!last.dobon && last.dobon === token,
      revealedCount: last.revealedCount,
      tokens: wikiTokenView(article, r.revealed, true, nameOf),
      guesses: r.guesses,
      points: roles.map((t) => ({
        name: nameOf(t),
        isYou: t === token,
        role: t === r.guesser ? "guesser" : "revealer",
        reveals: last.reveals[t] ?? 0,
        points: last.points[t] ?? 0,
        dobon: t === last.dobon,
      })),
      misses: last.misses ?? 0,
      missPenalty: (last.misses ?? 0) * WIKI_MISS_PENALTY,
      ...roundDifficultyView(last),
    };
  }

  const isResults = state.phase === "results";
  return {
    players: players.map((t) => ({
      id: publicIdOf(t),
      name: nameOf(t),
      active: isActive(presence[t], now),
      isYou: t === token,
      score: scores[t] ?? 0,
    })),
    isPlayer: players.includes(token),
    minPlayers: WIKI_MIN_PLAYERS,
    maxPlayers: WIKI_MAX_PLAYERS,
    rounds: state.settings.wikiRounds ?? WIKI_DEFAULT_ROUNDS,
    totalTurns: wikiTotalTurns(state),
    remainingTurns: wikiRemainingTurns(state),
    maxReveals: WIKI_MAX_REVEALS,
    round,
    judged,
    ranking: isResults
      ? wikiRanking(state).map((x) => ({ name: nameOf(x.token), isYou: x.token === token, score: x.score, rank: x.rank }))
      : null,
    history: isResults
      ? results.map((x) => ({
          qIndex: x.qIndex,
          title: x.title,
          url: wikiUrl(x.title),
          status: x.status,
          guesserName: nameOf(x.guesser),
          guesserIsYou: x.guesser === token,
          dobonName: x.dobon ? nameOf(x.dobon) : null,
          revealedCount: x.revealedCount,
          myPoints: token in x.points ? x.points[token] : null,
        }))
      : null,
  };
}

/** ひと文字リーグの画面用の状態。出題中は答え（読み）も、ほかの人が書いた文字も返さない */
function mojiView(state: RoomState, presence: PresenceMap, token: string, now: number): MojiView {
  const nameOf = (t: string) => state.clients[t]?.name ?? "（退出した人）";
  const round = state.phase === "question" ? state.mojiRound : null;
  const players = (state.mojiPlayers ?? []).map((t) => {
    const pos = round ? round.participants.indexOf(t) : -1;
    const input = round?.inputs[t];
    return {
      id: publicIdOf(t),
      name: nameOf(t),
      active: isActive(presence[t], now),
      isYou: t === token,
      position: pos >= 0 ? pos : null,
      locked: input?.locked ?? false,
      typed: !!input?.char,
    };
  });
  const reveal = (r: MojiResult): MojiRevealed => {
    const expected = readingChars(r.question.reading);
    return {
      qIndex: r.qIndex,
      q: r.question.q,
      answer: r.question.answer,
      reading: r.question.reading,
      rate: r.question.rate,
      status: r.status,
      chars: r.participants.map((t, i) => ({
        name: nameOf(t),
        isYou: t === token,
        input: r.inputs[i],
        expected: [...r.question.reading.normalize("NFKC")][i] ?? expected[i] ?? "",
        correct: r.correct[i],
      })),
    };
  };
  const results = state.mojiResults ?? [];
  const last = results[results.length - 1];
  const mine = round?.inputs[token];
  const myPos = round ? round.participants.indexOf(token) : -1;
  const { score, total } = mojiScore(state);
  return {
    players,
    isPlayer: (state.mojiPlayers ?? []).includes(token),
    minPlayers: MOJI_MIN_PLAYERS,
    maxPlayers: MOJI_MAX_PLAYERS,
    gameLength: MOJI_GAME_LENGTH,
    doneCount: mojiDoneCount(state),
    round: round
      ? {
          length: round.participants.length,
          myPosition: myPos >= 0 ? myPos : null,
          myChar: mine?.char ?? null,
          myLocked: mine?.locked ?? false,
          waiting: state.timer?.paused ?? false,
        }
      : null,
    judged: state.phase === "judging" && last && last.qIndex === state.qIndex ? reveal(last) : null,
    history: state.phase === "results" ? results.map(reveal) : null,
    score,
    total,
  };
}

function bomberView(
  state: RoomState,
  presence: PresenceMap,
  token: string,
  now: number,
  set: BomberSet | undefined,
  allBomberSets: () => BomberSet[]
): BomberView {
  const nameOf = (t: string) => state.clients[t]?.name ?? "（退出した人）";
  const slotView = (s: BomberSlot, qIndex: number) => ({
    name: nameOf(s.token),
    isYou: s.token === token,
    display: set?.questions[qIndex].answers[s.answerIndex]?.display ?? s.text,
    aiInput: s.ai ? s.text : null,
  });
  const missView = (m: BomberMiss) => ({
    name: nameOf(m.token),
    isYou: m.token === token,
    text: m.text,
    reason: m.reason,
    seq: m.seq,
  });
  const reviewOf = (qIndex: number) => {
    const r = state.bomberResults.find((x) => x.qIndex === qIndex);
    const q = set!.questions[qIndex];
    const slots = r?.slots ?? [];
    return {
      q: q.q,
      target: r?.target ?? BOMBER_SLOTS,
      cleared: r?.cleared ?? false,
      heldBy: r?.heldBy ? nameOf(r.heldBy) : null,
      heldByYou: !!r?.heldBy && r.heldBy === token,
      slots: slots.map((s) => slotView(s, qIndex)),
      answers: q.answers.flatMap((a, i) => {
        const by = slots.find((s) => s.answerIndex === i);
        if (!by && i >= BOMBER_REVEAL_LIMIT) return [];
        return [
          {
            ...(a.prompt ? { prompt: a.prompt } : {}),
            ...(a.image ? { image: a.image } : {}),
            ...(a.reading ? { reading: a.reading } : {}),
            display: a.display,
            by: by ? nameOf(by.token) : null,
          },
        ];
      }),
      totalAnswers: q.answers.length,
      misses: (r?.misses ?? []).map(missView),
      points: roundPoints(slots.length),
    };
  };

  const players = state.bomberPlayers;
  const round = state.bomberRound;
  let roundView: BomberView["round"] = null;
  if (state.phase === "question" && round && set && players.length > 0) {
    // 残りの枠を誰が答えるか: 今の回答者から順にたどる
    const upcoming: string[] = [];
    let who = round.turnToken;
    for (let k = round.slots.length; k < round.target; k++) {
      if (k > round.slots.length) who = nextPlayer(players, who, round.resting);
      upcoming.push(nameOf(who));
    }
    roundView = {
      target: round.target,
      slots: round.slots.map((s) => slotView(s, state.qIndex)),
      upcoming,
      turnId: publicIdOf(round.turnToken),
      turnName: nameOf(round.turnToken),
      isYourTurn: round.turnToken === token,
      lastMiss: round.lastMiss
        ? {
            name: nameOf(round.lastMiss.token),
            text: round.lastMiss.text,
            reason: round.lastMiss.reason,
            seq: round.lastMiss.seq,
          }
        : null,
      misses: round.misses.map(missView),
      panels: set.questions[state.qIndex].panels
        ? set.questions[state.qIndex].answers.map((a, i) => {
            const filled = round.slots.find((s) => s.answerIndex === i);
            // 写真の元ページ（ファイル名に答えが入っていることが多い）は、出題中は伏せる
            const image = a.image && {
              src: a.image.src,
              author: a.image.author,
              license: a.image.license,
              ...(a.image.licenseUrl ? { licenseUrl: a.image.licenseUrl } : {}),
            };
            return {
              prompt: a.prompt ?? "",
              display: filled ? a.display : null,
              by: filled ? nameOf(filled.token) : null,
              isYou: filled?.token === token,
              ...(image ? { image } : {}),
              // 読みは答えと同じく、開いたパネルにだけ付ける
              ...(filled && a.reading ? { reading: a.reading } : {}),
            };
          })
        : null,
      waiting: state.timer?.paused ?? false,
    };
  }

  return {
    setMeta: allBomberSets().map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      played: state.playedSetIds.includes(s.id),
    })),
    players: players.map((t) => ({
      id: publicIdOf(t),
      name: nameOf(t),
      active: isActive(presence[t], now),
      isYou: t === token,
      resting: state.phase === "question" && !!round?.resting.includes(t),
    })),
    isPlayer: players.includes(token),
    round: roundView,
    judged: state.phase === "judging" && set ? reviewOf(state.qIndex) : null,
    history:
      state.phase === "results" && set
        ? state.bomberResults
            .slice()
            .sort((a, b) => a.qIndex - b.qIndex)
            .map((r) => reviewOf(r.qIndex))
        : null,
    totalPoints: totalBomberPoints(state),
    maxPoints: set ? maxBomberPoints(set) : 10 * roundPoints(BOMBER_SLOTS),
  };
}

export type { Role };
