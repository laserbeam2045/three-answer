import type { DrawProgress, PresenceMap, RoomState, TimerState } from "../types";
import { isActive } from "../types";
import { EngineError } from "../errors";
import { isExpired } from "../time";
import { DRAW_DEFAULT_SECONDS, DRAW_MAX_PLAYERS, DRAW_MIN_PLAYERS, DRAW_SECONDS_OPTIONS } from "./constants";
import { DRAW_PROMPTS, drawPromptById } from "./prompts";

/**
 * お絵描きレース。全員に同じお題を同じ順に出し、各自が描いた絵を AI に当ててもらえたら次のお題へ進む。
 * 制限時間が来たら、当ててもらえた数の多い順に順位をつける（同じ数なら、その数に早く達した人が上）。
 * 絵の判定（AI）はサーバーの /api/rooms/[roomId]/draw で行い、当たったときだけ drawClear でここに反映する
 */

export function normalizeDraw(state: RoomState): void {
  state.drawPlayers ??= [];
  state.drawRace ??= null;
  state.drawGames ??= 0;
  state.drawSeenIds ??= [];
  state.settings.drawSeconds ??= DRAW_DEFAULT_SECONDS;
}

function requireHost(state: RoomState, token: string, message: string): void {
  if (token !== state.hostToken) throw new EngineError(message);
}

function raceTimer(seconds: number, now: number): TimerState {
  return { totalMs: seconds * 1000, revealMs: 0, elapsedBeforeResumeMs: 0, resumedAt: now, paused: false };
}

function freshProgress(): DrawProgress {
  return { index: 0, cleared: 0, passes: 0, lastClearAt: null };
}

function shuffled<T>(xs: readonly T[], random: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 当ててもらえた数の多い順（同じ数なら、その数に早く達した人が上）。同じ数・同じ時刻なら同じ順位 */
export function drawRanking(state: RoomState): { token: string; cleared: number; passes: number; rank: number }[] {
  const progress = state.drawRace?.progress ?? {};
  const list = Object.entries(progress)
    .map(([token, p]) => ({ token, cleared: p.cleared, passes: p.passes, at: p.lastClearAt ?? Infinity }))
    .sort((a, b) => b.cleared - a.cleared || a.at - b.at);
  return list.map((x) => ({
    token: x.token,
    cleared: x.cleared,
    passes: x.passes,
    rank: list.findIndex((y) => y.cleared === x.cleared && y.at === x.at) + 1,
  }));
}

/** 今描いているお題（描き終えていれば null） */
export function drawCurrentPrompt(state: RoomState, token: string) {
  const race = state.drawRace;
  const p = race?.progress[token];
  if (!race || !p) return null;
  const id = race.order[p.index];
  return id === undefined ? null : (drawPromptById(id) ?? null);
}

/** このレースで誰かが描いたお題を「出たお題」の最後に移す（次のレースでは、まだ出ていないお題から出す） */
function rememberSeen(state: RoomState): void {
  const race = state.drawRace;
  if (!race) return;
  const reached = Math.max(-1, ...Object.values(race.progress).map((p) => p.index));
  const ids = race.order.slice(0, Math.min(race.order.length, reached + 1));
  const set = new Set(ids);
  state.drawSeenIds = [...(state.drawSeenIds ?? []).filter((id) => !set.has(id)), ...ids];
}

/** 出す順番: まだ出ていないお題をばらばらに並べ、そのあとに出たお題を古い順に */
export function drawOrder(seenIds: readonly number[], random: () => number): number[] {
  const all = new Set(DRAW_PROMPTS.map((p) => p.id));
  const seen = seenIds.filter((id) => all.has(id));
  const seenSet = new Set(seen);
  return [...shuffled(DRAW_PROMPTS.map((p) => p.id).filter((id) => !seenSet.has(id)), random), ...seen];
}

function finishRace(state: RoomState, now: number): void {
  rememberSeen(state);
  state.phase = "results";
  state.timer = null;
  const ranking = drawRanking(state).map((x) => ({
    name: state.clients[x.token]?.name ?? "（退出した人）",
    score: x.cleared,
    rank: x.rank,
  }));
  state.gameRecords.push({
    mode: "draw",
    setId: "draw",
    score: ranking[0]?.score ?? 0,
    total: ranking.length,
    finishedAt: now,
    ranking,
  });
}

function resetToLobby(state: RoomState): void {
  if (state.phase === "question") rememberSeen(state);
  state.phase = "lobby";
  state.qIndex = 0;
  state.timer = null;
  state.pausedRoles = [];
  state.drawRace = null;
}

/** 参加者全員がお題を描き終えた */
function allFinished(state: RoomState): boolean {
  const race = state.drawRace!;
  const players = state.drawPlayers!;
  return players.length > 0 && players.every((t) => (race.progress[t]?.index ?? 0) >= race.order.length);
}

/** 遅延遷移: 時間切れ・全員がお題を描き終えたらレースを終える */
export function drawTick(state: RoomState, _presence: PresenceMap, now: number): boolean {
  normalizeDraw(state);
  if (state.phase !== "question" || !state.drawRace || !state.timer) return false;
  if (isExpired(state.timer, now) || allFinished(state)) {
    finishRace(state, now);
    return true;
  }
  return false;
}

/** レース中で、制限時間が残っているか */
export function drawRacing(state: RoomState, now: number): boolean {
  return state.phase === "question" && !!state.drawRace && !!state.timer && !isExpired(state.timer, now);
}

export function drawStart(state: RoomState, token: string, presence: PresenceMap, now: number, random: () => number = Math.random): void {
  if (state.phase !== "lobby") throw new EngineError("すでに開始しています");
  requireHost(state, token, "ルーム作成者のみゲームを開始できます");
  const players = state.drawPlayers!;
  if (players.length < DRAW_MIN_PLAYERS) throw new EngineError("参加者がいません");
  if (players.length > DRAW_MAX_PLAYERS) throw new EngineError(`${DRAW_MAX_PLAYERS}人までで遊べます`);
  for (const t of players) {
    if (!isActive(presence[t], now)) throw new EngineError(`${state.clients[t]?.name ?? "参加者"}さんが席を離れています`);
  }
  state.drawGames = (state.drawGames ?? 0) + 1;
  state.drawRace = {
    game: state.drawGames,
    order: drawOrder(state.drawSeenIds ?? [], random),
    progress: Object.fromEntries(players.map((t) => [t, freshProgress()])),
  };
  state.qIndex = 0;
  state.phase = "question";
  state.timer = raceTimer(state.settings.drawSeconds ?? DRAW_DEFAULT_SECONDS, now);
}

export function drawBackToLobby(state: RoomState, token: string): void {
  if (state.phase !== "results" && token !== state.hostToken)
    throw new EngineError("ゲームの途中で終われるのはルーム作成者のみです");
  if (state.phase === "results" && !state.drawPlayers!.includes(token) && token !== state.hostToken)
    throw new EngineError("参加者またはホストのみ操作できます");
  resetToLobby(state);
}

export function drawJoin(state: RoomState, token: string): void {
  if (state.drawPlayers!.includes(token)) return;
  if (state.drawPlayers!.length >= DRAW_MAX_PLAYERS) throw new EngineError(`参加できるのは${DRAW_MAX_PLAYERS}人までです`);
  state.drawPlayers = [...state.drawPlayers!, token];
  // 途中参加: 最初のお題から（抜けて戻った人は続きから）
  const race = state.drawRace;
  if (state.phase === "question" && race && !race.progress[token]) race.progress = { ...race.progress, [token]: freshProgress() };
}

function removePlayer(state: RoomState, target: string): void {
  if (!state.drawPlayers!.includes(target)) return;
  state.drawPlayers = state.drawPlayers!.filter((t) => t !== target);
  const race = state.drawRace;
  if (state.phase === "question" && race) {
    // 1枚も当ててもらえていない人は順位からも外す（当ててもらえた人の記録は残す）
    if ((race.progress[target]?.cleared ?? 0) === 0) {
      const { [target]: _gone, ...rest } = race.progress;
      void _gone;
      race.progress = rest;
    }
    if (state.drawPlayers.length === 0) resetToLobby(state);
  }
}

export function drawLeave(state: RoomState, token: string): void {
  removePlayer(state, token);
}

export function drawKick(state: RoomState, token: string, target: string | null): void {
  requireHost(state, token, "参加者を外せるのはルーム作成者のみです");
  if (target) removePlayer(state, target);
}

function myProgress(state: RoomState, token: string, index: number, now: number): DrawProgress {
  if (!drawRacing(state, now)) throw new EngineError("レース中ではありません");
  const p = state.drawRace!.progress[token];
  if (!p || !state.drawPlayers!.includes(token)) throw new EngineError("参加者ではありません");
  if (p.index >= state.drawRace!.order.length) throw new EngineError("お題をすべて描き終えました");
  if (p.index !== index) throw new EngineError("このお題はもう終わっています");
  return p;
}

/** 今のお題をパスする */
export function drawPass(state: RoomState, token: string, index: number, now: number): void {
  const p = myProgress(state, token, index, now);
  p.index += 1;
  p.passes += 1;
}

/** AI に当ててもらえた（サーバーが判定したときだけ呼ぶ。クライアントの操作からは呼ばない） */
export function drawClear(state: RoomState, token: string, index: number, now: number): void {
  const p = myProgress(state, token, index, now);
  p.index += 1;
  p.cleared += 1;
  p.lastClearAt = now;
}

/** 判定を頼めるか確かめ、今のお題を返す（AI に問い合わせる前に、サーバーが読み込んだ状態で確かめる） */
export function drawPromptToJudge(state: RoomState, token: string, index: number, now: number) {
  normalizeDraw(state);
  myProgress(state, token, index, now);
  return drawCurrentPrompt(state, token)!;
}

export function setDrawSeconds(state: RoomState, token: string, seconds: number): void {
  if (state.phase !== "lobby") throw new EngineError("ロビーでのみ変更できます");
  requireHost(state, token, "制限時間はルーム作成者のみ変更できます");
  const s = Math.round(seconds);
  if (!(DRAW_SECONDS_OPTIONS as readonly number[]).includes(s)) throw new EngineError("不正な秒数です");
  state.settings.drawSeconds = s;
}
