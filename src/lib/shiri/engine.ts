import type { PresenceMap, RoomState, ShiriChainItem, ShiriGameState, TimerState } from "../types";
import { isActive } from "../types";
import { EngineError } from "../errors";
import { isExpired } from "../time";
import { publicIdOf } from "../publicId";
import {
  cleanShiriWord,
  firstKana,
  lastKana,
  SHIRI_DEFAULT_LAPS,
  SHIRI_DEFAULT_SECONDS,
  SHIRI_LAPS_OPTIONS,
  SHIRI_MAX_PLAYERS,
  SHIRI_MIN_PLAYERS,
  SHIRI_SECONDS_OPTIONS,
  SHIRI_START_WORD,
  shiriLinked,
  shiriWordError,
} from "./constants";

/**
 * 絵しりとり。参加者が順番に1枚ずつ絵を描く。描く人は前の人の絵だけを見て（言葉は見えない）何の絵かを考え、
 * その最後の文字から始まるものを描いて、描いたものを言葉でも入力する（入力した言葉は結果まで誰にも見せない）。
 * 全員が描き終えたら答え合わせ。前の言葉の最後の文字と次の言葉の最初の文字が合っていれば、そこはつながった。
 * 絵の受け付け（文字が書かれていないかの AI の確認）は /api/rooms/[roomId]/shiri で行い、通ったら shiriSubmit で反映する
 */

export function normalizeShiri(state: RoomState): void {
  state.shiriPlayers ??= [];
  state.shiriGame ??= null;
  state.shiriGames ??= 0;
  state.settings.shiriSeconds ??= SHIRI_DEFAULT_SECONDS;
  state.settings.shiriLaps ??= SHIRI_DEFAULT_LAPS;
}

function requireHost(state: RoomState, token: string, message: string): void {
  if (token !== state.hostToken) throw new EngineError(message);
}

function turnTimer(seconds: number, now: number): TimerState {
  return { totalMs: seconds * 1000, revealMs: 0, elapsedBeforeResumeMs: 0, resumedAt: now, paused: false };
}

function shuffled<T>(xs: readonly T[], random: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 今描いている人のトークン（ゲーム中でなければ null） */
export function shiriDrawer(state: RoomState): string | null {
  const g = state.shiriGame;
  if (state.phase !== "question" || !g || g.order.length === 0) return null;
  return g.order[g.pos % g.order.length] ?? null;
}

/**
 * しりとりのつながり。時間切れ・パスの手番は飛ばして、その前の言葉とつなぐ。
 * 最初の言葉は「しりとり」
 */
export function shiriChain(g: ShiriGameState, viewer: string): { chain: ShiriChainItem[]; linked: number; links: number } {
  let prev = SHIRI_START_WORD;
  let linked = 0;
  let links = 0;
  const chain = g.turns.map((t, turn): ShiriChainItem => {
    const item: ShiriChainItem = {
      turn,
      id: publicIdOf(t.drawer),
      name: t.name,
      isYou: t.drawer === viewer,
      word: t.word,
      guess: t.guess,
      linked: null,
      from: null,
      to: null,
    };
    if (t.word === null) return item;
    item.linked = shiriLinked(prev, t.word);
    item.from = lastKana(prev);
    item.to = firstKana(t.word);
    links += 1;
    if (item.linked) linked += 1;
    prev = t.word;
    return item;
  });
  return { chain, linked, links };
}

function finishGame(state: RoomState, now: number): void {
  state.phase = "results";
  state.timer = null;
  const g = state.shiriGame!;
  const { linked, links } = shiriChain(g, "");
  state.gameRecords.push({ mode: "shiri", setId: "shiri", score: linked, total: links, finishedAt: now });
}

/** 次の人の番へ（全部の手番が終わったら結果へ） */
function advance(state: RoomState, now: number): void {
  const g = state.shiriGame!;
  if (g.turns.length >= g.totalTurns || g.order.length === 0) {
    finishGame(state, now);
    return;
  }
  g.pos = (g.pos + 1) % g.order.length;
  state.qIndex = g.turns.length;
  state.timer = turnTimer(state.settings.shiriSeconds ?? SHIRI_DEFAULT_SECONDS, now);
}

/** 今の手番を、描かずに終える（時間切れ・パス・描く人が抜けた） */
function skipTurn(state: RoomState, now: number): void {
  const g = state.shiriGame!;
  const drawer = shiriDrawer(state);
  if (!drawer) return;
  g.turns.push({ drawer, name: state.clients[drawer]?.name ?? "（退出した人）", word: null, guess: null, at: now });
}

function resetToLobby(state: RoomState): void {
  state.phase = "lobby";
  state.qIndex = 0;
  state.timer = null;
  state.pausedRoles = [];
  state.shiriGame = null;
}

/** 遅延遷移: 時間切れなら、その手番を飛ばして次の人へ */
export function shiriTick(state: RoomState, _presence: PresenceMap, now: number): boolean {
  normalizeShiri(state);
  if (state.phase !== "question" || !state.shiriGame || !state.timer) return false;
  if (!isExpired(state.timer, now)) return false;
  skipTurn(state, now);
  advance(state, now);
  return true;
}

export function shiriStart(state: RoomState, token: string, presence: PresenceMap, now: number, random: () => number = Math.random): void {
  if (state.phase !== "lobby") throw new EngineError("すでに開始しています");
  requireHost(state, token, "ルーム作成者のみゲームを開始できます");
  const players = state.shiriPlayers!;
  if (players.length < SHIRI_MIN_PLAYERS) throw new EngineError(`参加者が${SHIRI_MIN_PLAYERS}人以上必要です`);
  if (players.length > SHIRI_MAX_PLAYERS) throw new EngineError(`${SHIRI_MAX_PLAYERS}人までで遊べます`);
  for (const t of players) {
    if (!isActive(presence[t], now)) throw new EngineError(`${state.clients[t]?.name ?? "参加者"}さんが席を離れています`);
  }
  state.shiriGames = (state.shiriGames ?? 0) + 1;
  state.shiriGame = {
    game: state.shiriGames,
    order: shuffled(players, random),
    pos: 0,
    turns: [],
    totalTurns: players.length * (state.settings.shiriLaps ?? SHIRI_DEFAULT_LAPS),
  };
  state.qIndex = 0;
  state.phase = "question";
  state.timer = turnTimer(state.settings.shiriSeconds ?? SHIRI_DEFAULT_SECONDS, now);
}

export function shiriBackToLobby(state: RoomState, token: string): void {
  if (state.phase !== "results" && token !== state.hostToken) throw new EngineError("ゲームの途中で終われるのはルーム作成者のみです");
  if (state.phase === "results" && !state.shiriPlayers!.includes(token) && token !== state.hostToken)
    throw new EngineError("参加者またはホストのみ操作できます");
  resetToLobby(state);
}

export function shiriJoin(state: RoomState, token: string): void {
  if (state.shiriPlayers!.includes(token)) return;
  if (state.shiriPlayers!.length >= SHIRI_MAX_PLAYERS) throw new EngineError(`参加できるのは${SHIRI_MAX_PLAYERS}人までです`);
  state.shiriPlayers = [...state.shiriPlayers!, token];
  // 途中参加: 今描いている人の1つ前に入る（一番最後に回ってくる）。全部の手数は変えない
  const g = state.shiriGame;
  if (state.phase === "question" && g && !g.order.includes(token)) {
    g.order.splice(g.pos, 0, token);
    g.pos += 1;
  }
}

function removePlayer(state: RoomState, target: string, now: number): void {
  if (!state.shiriPlayers!.includes(target)) return;
  state.shiriPlayers = state.shiriPlayers!.filter((t) => t !== target);
  const g = state.shiriGame;
  if (state.phase !== "question" || !g) return;
  const k = g.order.indexOf(target);
  if (k < 0) return;
  const wasDrawing = shiriDrawer(state) === target;
  if (wasDrawing) skipTurn(state, now);
  g.order.splice(k, 1);
  if (g.order.length < SHIRI_MIN_PLAYERS) {
    // 1人になったら、そこまでで答え合わせ（誰も描いていなければロビーへ）
    if (g.turns.some((t) => t.word !== null)) finishGame(state, now);
    else resetToLobby(state);
    return;
  }
  if (k < g.pos) g.pos -= 1;
  if (wasDrawing) {
    // 抜けた人の次の人（同じ位置に詰めて入る）の番にする
    g.pos = ((g.pos % g.order.length) - 1 + g.order.length) % g.order.length;
    advance(state, now);
  } else {
    g.pos %= g.order.length;
  }
}

export function shiriLeave(state: RoomState, token: string, now: number): void {
  removePlayer(state, token, now);
}

export function shiriKick(state: RoomState, token: string, target: string | null, now: number): void {
  requireHost(state, token, "参加者を外せるのはルーム作成者のみです");
  if (target) removePlayer(state, target, now);
}

/** 描く番の人か、今の手番かを確かめる */
export function requireShiriTurn(state: RoomState, token: string, turn: number, now: number): void {
  normalizeShiri(state);
  const g = state.shiriGame;
  if (state.phase !== "question" || !g || !state.timer || isExpired(state.timer, now)) throw new EngineError("この手番はもう終わっています");
  if (g.turns.length !== turn) throw new EngineError("この手番はもう終わっています");
  if (shiriDrawer(state) !== token) throw new EngineError("あなたの番ではありません");
}

/** 描いた絵を受け付ける（サーバーが絵を保存したあとに呼ぶ。クライアントの操作からは呼ばない） */
export function shiriSubmit(state: RoomState, token: string, turn: number, word: string, guess: string | null, now: number): void {
  requireShiriTurn(state, token, turn, now);
  const err = shiriWordError(word);
  if (err) throw new EngineError(err);
  state.shiriGame!.turns.push({ drawer: token, name: state.clients[token]?.name ?? "参加者", word: cleanShiriWord(word), guess, at: now });
  advance(state, now);
}

/** 描かずに次の人へ回す */
export function shiriPass(state: RoomState, token: string, turn: number, now: number): void {
  requireShiriTurn(state, token, turn, now);
  skipTurn(state, now);
  advance(state, now);
}

export function setShiriSeconds(state: RoomState, token: string, seconds: number): void {
  if (state.phase !== "lobby") throw new EngineError("ロビーでのみ変更できます");
  requireHost(state, token, "制限時間はルーム作成者のみ変更できます");
  const s = Math.round(seconds);
  if (!(SHIRI_SECONDS_OPTIONS as readonly number[]).includes(s)) throw new EngineError("不正な秒数です");
  state.settings.shiriSeconds = s;
}

export function setShiriLaps(state: RoomState, token: string, laps: number): void {
  if (state.phase !== "lobby") throw new EngineError("ロビーでのみ変更できます");
  requireHost(state, token, "描く回数はルーム作成者のみ変更できます");
  const n = Math.round(laps);
  if (!(SHIRI_LAPS_OPTIONS as readonly number[]).includes(n)) throw new EngineError("不正な回数です");
  state.settings.shiriLaps = n;
}
