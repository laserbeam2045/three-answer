import type {
  Action,
  BomberAnswerHint,
  AnswerState,
  PresenceMap,
  QuestionSet,
  Role,
  RoomState,
  WikiGuessHint,
  WikiStats,
} from "./types";
import { ROLES, isActive } from "./types";
import { judge } from "./judge";
import { isExpired, newTimer, pauseTimer, resumeTimer } from "./time";
import { EngineError } from "./errors";
import { tokenByPublicId } from "./publicId";
import { getBomberSet as defaultGetBomberSet } from "./sets";
import {
  bomberAnswer,
  bomberBackToLobby,
  bomberJoin,
  bomberKick,
  bomberLeave,
  bomberRest,
  bomberNext,
  bomberStart,
  bomberTick,
  setBomberSeconds,
  type GetBomberSet,
} from "./bomber/engine";
import { BOMBER_DEFAULT_SECONDS_PER_ANSWER } from "./bomber/match";
import {
  MOJI_DEFAULT_SECONDS,
  mojiBackToLobby,
  mojiInput,
  mojiJoin,
  mojiKick,
  mojiLeave,
  mojiLock,
  mojiNext,
  mojiStart,
  mojiTick,
  normalizeMoji,
  setMojiSeconds,
  setMojiRate,
  type MojiPool,
} from "./moji/engine";
import {
  normalizeWiki,
  setWikiRounds,
  wikiBackToLobby,
  wikiGuess,
  wikiJoin,
  wikiKick,
  wikiLeave,
  wikiNext,
  wikiPass,
  wikiReveal,
  wikiStart,
  wikiTick,
  type WikiPool,
} from "./wiki/engine";
import { WIKI_DEFAULT_ROUNDS } from "./wiki/constants";
import {
  drawBackToLobby,
  drawJoin,
  drawKick,
  drawLeave,
  drawPass,
  drawStart,
  drawTick,
  normalizeDraw,
  setDrawSeconds,
} from "./draw/engine";
import { DRAW_DEFAULT_SECONDS } from "./draw/constants";
import {
  normalizeShiri,
  setShiriLaps,
  setShiriSeconds,
  shiriBackToLobby,
  shiriJoin,
  shiriKick,
  shiriLeave,
  shiriPass,
  shiriStart,
  shiriTick,
} from "./shiri/engine";
import { SHIRI_DEFAULT_LAPS, SHIRI_DEFAULT_SECONDS } from "./shiri/constants";

export { EngineError };

function freshAnswers(): Record<Role, AnswerState> {
  return {
    A: { cardIndex: null, locked: false },
    B: { cardIndex: null, locked: false },
    C: { cardIndex: null, locked: false },
  };
}

export function createRoom(
  roomId: string,
  hostToken: string,
  hostName: string,
  now: number
): RoomState {
  return {
    v: 1,
    roomId,
    createdAt: now,
    hostToken,
    clients: { [hostToken]: { name: hostName } },
    seats: {},
    phase: "lobby",
    setId: null,
    playedSetIds: [],
    gameRecords: [],
    qIndex: 0,
    timer: null,
    pausedRoles: [],
    answers: freshAnswers(),
    results: [],
    settings: {
      answerSeconds: 45,
      bomberSecondsPerAnswer: BOMBER_DEFAULT_SECONDS_PER_ANSWER,
      mojiSeconds: MOJI_DEFAULT_SECONDS,
      wikiRounds: WIKI_DEFAULT_ROUNDS,
      drawSeconds: DRAW_DEFAULT_SECONDS,
      shiriSeconds: SHIRI_DEFAULT_SECONDS,
      shiriLaps: SHIRI_DEFAULT_LAPS,
    },
    mode: "three",
    bomberPlayers: [],
    bomberRound: null,
    bomberResults: [],
    mojiPlayers: [],
    mojiCurrent: null,
    mojiRound: null,
    mojiResults: [],
    mojiUsedIds: [],
    mojiAskedIds: [],
    wikiPlayers: [],
    wikiTurns: {},
    wikiArticle: null,
    wikiRound: null,
    wikiResults: [],
    wikiScores: {},
    wikiUsedIds: [],
    wikiAskedIds: [],
    drawPlayers: [],
    drawRace: null,
    drawGames: 0,
    shiriPlayers: [],
    shiriGame: null,
    shiriGames: 0,
  };
}

/** ファイブボンバー追加前に作られたルームの欠けているフィールドを補う */
export function normalizeRoom(state: RoomState): void {
  state.mode ??= "three";
  state.bomberPlayers ??= [];
  state.bomberRound ??= null;
  state.bomberResults ??= [];
  if (state.bomberRound) {
    state.bomberRound.target ??= 5;
    state.bomberRound.misses ??= [];
    state.bomberRound.resting ??= [];
  }
  // 以前は「1問あたりの秒数」（bomberSeconds）だった。答え1つあたりに変えたので、無ければ既定値にする
  state.settings.bomberSecondsPerAnswer ??= BOMBER_DEFAULT_SECONDS_PER_ANSWER;
  normalizeMoji(state);
  normalizeWiki(state);
  normalizeDraw(state);
  normalizeShiri(state);
}

export function roleOf(state: RoomState, token: string): Role | null {
  for (const role of ROLES) if (state.seats[role] === token) return role;
  return null;
}

/** 未知トークンを観戦者として登録する（GET時に呼ぶ）。変更があれば true */
export function ensureClient(state: RoomState, token: string, name?: string): boolean {
  if (state.clients[token]) return false;
  const n = name?.trim() || `観戦者${Object.keys(state.clients).length + 1}`;
  state.clients[token] = { name: n };
  return true;
}

/**
 * 遅延遷移: pause/resume/期限切れ判定/全員ロック判定。
 * state を直接変更し、変化があれば true を返す（呼び出し側でCAS書き込み）。
 */
export function tick(
  state: RoomState,
  presence: PresenceMap,
  now: number,
  getSet: (id: string) => QuestionSet | undefined
): boolean {
  normalizeRoom(state);
  if (state.mode === "bomber") return bomberTick(state, presence, now);
  if (state.mode === "moji") return mojiTick(state, presence, now);
  if (state.mode === "wiki") return wikiTick(state, presence, now);
  if (state.mode === "draw") return drawTick(state, presence, now);
  if (state.mode === "shiri") return shiriTick(state, presence, now);

  let changed = false;

  if (state.phase !== "question" || !state.timer) return changed;

  const inactiveRoles = ROLES.filter((r) => {
    const token = state.seats[r];
    return !token || !isActive(presence[token], now);
  });

  if (inactiveRoles.length > 0 && !state.timer.paused) {
    state.timer = pauseTimer(state.timer, now);
    state.pausedRoles = inactiveRoles;
    changed = true;
  } else if (inactiveRoles.length === 0 && state.timer.paused) {
    state.timer = resumeTimer(state.timer, now);
    state.pausedRoles = [];
    changed = true;
  } else if (inactiveRoles.length > 0) {
    // pausedRoles の表示を最新化
    const same =
      inactiveRoles.length === state.pausedRoles.length &&
      inactiveRoles.every((r, i) => state.pausedRoles[i] === r);
    if (!same) {
      state.pausedRoles = inactiveRoles;
      changed = true;
    }
  }

  const allLocked = ROLES.every((r) => state.answers[r].locked);
  const expired = isExpired(state.timer, now);
  if (allLocked || expired) {
    doJudge(state, getSet);
    changed = true;
  }

  return changed;
}

function doJudge(state: RoomState, getSet: (id: string) => QuestionSet | undefined): void {
  const set = state.setId ? getSet(state.setId) : undefined;
  if (!set) throw new EngineError("set not found");
  const question = set.questions[state.qIndex];
  const result = judge(set, question, state.answers, state.qIndex);
  state.results = [...state.results.filter((r) => r.qIndex !== state.qIndex), result];
  state.phase = "judging";
  state.timer = null;
  state.pausedRoles = [];
}

function startQuestion(state: RoomState, set: QuestionSet, now: number): void {
  const q = set.questions[state.qIndex];
  state.phase = "question";
  state.timer = newTimer(q.q, state.settings.answerSeconds, now);
  state.answers = freshAnswers();
  state.pausedRoles = [];
}

export function applyAction(
  state: RoomState,
  token: string,
  action: Action,
  presence: PresenceMap,
  now: number,
  getSet: (id: string) => QuestionSet | undefined,
  allSets: () => QuestionSet[],
  getBomberSet: GetBomberSet = defaultGetBomberSet,
  bomberHint?: BomberAnswerHint,
  /** ひと文字リーグの問題の候補（開始・次の問題で使う。サーバーが読み込んで渡す） */
  mojiPool?: MojiPool,
  /** 黒ひげWiki一発の記事の候補（開始・次の出題で使う） */
  wikiPool?: WikiPool,
  /** 黒ひげWiki一発の、記事ごとのこれまでの記録（難しさの見込みに使う。無ければ補正なし） */
  wikiStats?: WikiStats,
  /** 黒ひげWiki一発の答えを、サーバーが事前に AI で正解と判定した結果 */
  wikiHint?: WikiGuessHint
): void {
  normalizeRoom(state);
  ensureClient(state, token);
  const role = roleOf(state, token);
  const bomber = state.mode === "bomber";
  const moji = state.mode === "moji";
  const wiki = state.mode === "wiki";
  const draw = state.mode === "draw";
  const shiri = state.mode === "shiri";

  if (state.mode !== "three" && (action.type === "select" || action.type === "lock" || action.type === "unlock"))
    throw new EngineError("このモードでは使えない操作です");
  if (
    !moji &&
    (action.type === "mojiJoin" ||
      action.type === "mojiLeave" ||
      action.type === "mojiKick" ||
      action.type === "mojiInput" ||
      action.type === "mojiLock" ||
      action.type === "setMojiSeconds" ||
      action.type === "setMojiRate")
  )
    throw new EngineError("ひと文字リーグのモードではありません");
  if (
    !wiki &&
    (action.type === "wikiJoin" ||
      action.type === "wikiLeave" ||
      action.type === "wikiKick" ||
      action.type === "wikiReveal" ||
      action.type === "wikiGuess" ||
      action.type === "wikiPass" ||
      action.type === "setWikiRounds")
  )
    throw new EngineError("黒ひげWiki一発のモードではありません");
  if (
    !draw &&
    (action.type === "drawJoin" ||
      action.type === "drawLeave" ||
      action.type === "drawKick" ||
      action.type === "drawPass" ||
      action.type === "setDrawSeconds")
  )
    throw new EngineError("お絵描きレースのモードではありません");
  if (
    !shiri &&
    (action.type === "shiriJoin" ||
      action.type === "shiriLeave" ||
      action.type === "shiriKick" ||
      action.type === "shiriPass" ||
      action.type === "setShiriSeconds" ||
      action.type === "setShiriLaps")
  )
    throw new EngineError("絵しりとりのモードではありません");
  if (
    !bomber &&
    (action.type === "bomberJoin" ||
      action.type === "bomberLeave" ||
      action.type === "bomberRest" ||
      action.type === "bomberKick" ||
      action.type === "bomberAnswer" ||
      action.type === "setBomberSeconds")
  )
    throw new EngineError("ファイブボンバーのモードではありません");

  switch (action.type) {
    case "setName": {
      const name = action.name.trim().slice(0, 20);
      if (!name) throw new EngineError("名前を入力してください");
      state.clients[token] = { name };
      return;
    }

    case "sit": {
      if (!ROLES.includes(action.role)) throw new EngineError("不正な席です");
      if (bomber && state.phase !== "lobby") throw new EngineError("ゲーム中は席を移動できません");
      const current = state.seats[action.role];
      if (current === token) return;
      if (role !== null && state.phase !== "lobby") throw new EngineError("ゲーム中は席を移動できません");
      if (current) {
        // ゲーム中の非アクティブ席のみ引き継ぎ可能
        const occupied = isActive(presence[current], now);
        if (occupied) throw new EngineError("その席は使用中です");
        if (state.phase === "lobby") {
          // ロビーでは非アクティブなら自由に置き換え
        }
      }
      // 元の席を離れる
      if (role !== null) delete state.seats[role];
      state.seats[action.role] = token;
      return;
    }

    case "standUp": {
      if (state.phase !== "lobby") throw new EngineError("ロビーでのみ席を立てます");
      if (role === null) return;
      delete state.seats[role];
      return;
    }

    case "selectSet": {
      if (state.phase !== "lobby") throw new EngineError("ロビーでのみ選択できます");
      if (token !== state.hostToken)
        throw new EngineError("問題セットはルーム作成者のみ選べます");
      const exists = bomber ? getBomberSet(action.setId) : getSet(action.setId);
      if (!exists) throw new EngineError("セットが見つかりません");
      state.setId = action.setId;
      return;
    }

    case "setAnswerSeconds": {
      if (state.phase !== "lobby") throw new EngineError("ロビーでのみ変更できます");
      if (token !== state.hostToken)
        throw new EngineError("解答時間はルーム作成者のみ変更できます");
      const s = Math.round(action.seconds);
      if (![30, 45, 60, 90].includes(s)) throw new EngineError("不正な秒数です");
      state.settings.answerSeconds = s;
      return;
    }

    case "start": {
      if (bomber) return bomberStart(state, token, presence, now, getBomberSet);
      if (moji) return mojiStart(state, token, presence, now, mojiPool);
      if (wiki) return wikiStart(state, token, presence, now, wikiPool, wikiStats);
      if (draw) return drawStart(state, token, presence, now);
      if (shiri) return shiriStart(state, token, presence, now);
      if (state.phase !== "lobby") throw new EngineError("すでに開始しています");
      if (token !== state.hostToken)
        throw new EngineError("ルーム作成者のみゲームを開始できます");
      const set = state.setId ? getSet(state.setId) : undefined;
      if (!set) throw new EngineError("問題セットを選択してください");
      for (const r of ROLES) {
        const t = state.seats[r];
        if (!t) throw new EngineError("3人揃っていません");
        if (!isActive(presence[t], now)) throw new EngineError(`${state.clients[t]?.name ?? r}さんが非アクティブです`);
      }
      state.qIndex = 0;
      state.results = [];
      startQuestion(state, set, now);
      return;
    }

    case "select": {
      if (state.phase !== "question") throw new EngineError("回答フェーズではありません");
      if (role === null) throw new EngineError("観戦者は回答できません");
      const a = state.answers[role];
      if (a.locked) throw new EngineError("すでに決定済みです");
      const set = getSet(state.setId!);
      if (
        action.cardIndex !== null &&
        (!Number.isInteger(action.cardIndex) ||
          action.cardIndex < 0 ||
          action.cardIndex >= (set?.hands[role].length ?? 10))
      )
        throw new EngineError("不正なカードです");
      a.cardIndex = action.cardIndex;
      return;
    }

    case "lock": {
      if (state.phase !== "question") throw new EngineError("回答フェーズではありません");
      if (role === null) throw new EngineError("観戦者は回答できません");
      state.answers[role].locked = true;
      // 全員ロックなら tick が判定する（呼び出し側で必ず tick が走る）
      return;
    }

    case "unlock": {
      if (state.phase !== "question") throw new EngineError("回答フェーズではありません");
      if (role === null) throw new EngineError("観戦者は回答できません");
      const allLocked = ROLES.every((r) => state.answers[r].locked);
      if (allLocked) throw new EngineError("全員決定済みのため変更できません");
      state.answers[role].locked = false;
      return;
    }

    case "next": {
      if (bomber) return bomberNext(state, token, now, getBomberSet);
      if (moji) return mojiNext(state, token, now, mojiPool);
      if (wiki) return wikiNext(state, token, now, wikiPool, wikiStats);
      if (draw) throw new EngineError("お絵描きレースでは使えない操作です");
      if (shiri) throw new EngineError("絵しりとりでは使えない操作です");
      if (state.phase !== "judging") throw new EngineError("判定フェーズではありません");
      if (token !== state.hostToken)
        throw new EngineError("次へ進めるのはルーム作成者のみです");
      const set = getSet(state.setId!);
      if (!set) throw new EngineError("set not found");
      if (state.qIndex >= set.questions.length - 1) {
        state.phase = "results";
        if (!state.playedSetIds.includes(set.id)) state.playedSetIds.push(set.id);
        state.gameRecords.push({
          setId: set.id,
          score: state.results.filter((r) => r.correct).length,
          total: set.questions.length,
          finishedAt: now,
        });
      } else {
        state.qIndex += 1;
        startQuestion(state, set, now);
      }
      return;
    }

    case "backToLobby": {
      if (bomber) return bomberBackToLobby(state, token);
      if (moji) return mojiBackToLobby(state, token);
      if (wiki) return wikiBackToLobby(state, token);
      if (draw) return drawBackToLobby(state, token);
      if (shiri) return shiriBackToLobby(state, token);
      if (state.phase !== "results") throw new EngineError("結果フェーズではありません");
      if (role === null && token !== state.hostToken)
        throw new EngineError("着席者またはホストのみ操作できます");
      state.phase = "lobby";
      state.setId = null;
      state.qIndex = 0;
      state.results = [];
      state.timer = null;
      state.answers = freshAnswers();
      state.pausedRoles = [];
      // allSets を使い、未プレイのセットがあれば選択肢として残す（何もしないでよい）
      void allSets;
      return;
    }

    case "setMode": {
      if (state.phase !== "lobby") throw new EngineError("ロビーでのみ変更できます");
      if (token !== state.hostToken)
        throw new EngineError("ゲームの種類はルーム作成者のみ選べます");
      if (action.mode !== "three" && action.mode !== "bomber" && action.mode !== "moji" && action.mode !== "wiki" && action.mode !== "draw" && action.mode !== "shiri")
        throw new EngineError("不正なモードです");
      if (state.mode === action.mode) return;
      state.mode = action.mode;
      state.setId = null;
      return;
    }

    case "setBomberSeconds":
      return setBomberSeconds(state, token, action.seconds);

    case "bomberJoin":
      return bomberJoin(state, token);

    case "bomberLeave":
      return bomberLeave(state, token);
    case "bomberRest":
      return bomberRest(state, token, action.rest === true);

    case "bomberKick":
      return bomberKick(state, token, tokenByPublicId(state.bomberPlayers, action.id));

    case "bomberAnswer":
      return bomberAnswer(state, token, action.text, now, getBomberSet, bomberHint);

    case "setMojiSeconds":
      return setMojiSeconds(state, token, action.seconds);
    case "setMojiRate":
      return setMojiRate(state, token, action.min, action.max);
    case "mojiJoin":
      return mojiJoin(state, token);
    case "mojiLeave":
      return mojiLeave(state, token);
    case "mojiKick":
      return mojiKick(state, token, tokenByPublicId(state.mojiPlayers ?? [], action.id));
    case "mojiInput":
      return mojiInput(state, token, action.char, now);
    case "mojiLock":
      return mojiLock(state, token, action.locked === true, now);

    case "setWikiRounds":
      return setWikiRounds(state, token, action.rounds);
    case "wikiJoin":
      return wikiJoin(state, token);
    case "wikiLeave":
      return wikiLeave(state, token, now);
    case "wikiKick":
      return wikiKick(state, token, tokenByPublicId(state.wikiPlayers ?? [], action.id), now);
    case "wikiReveal":
      return wikiReveal(state, token, action.link, now);
    case "wikiGuess":
      return wikiGuess(state, token, action.text, now, wikiHint);
    case "wikiPass":
      return wikiPass(state, token, now);

    case "setDrawSeconds":
      return setDrawSeconds(state, token, action.seconds);
    case "drawJoin":
      return drawJoin(state, token);
    case "drawLeave":
      return drawLeave(state, token);
    case "drawKick":
      return drawKick(state, token, tokenByPublicId(state.drawPlayers ?? [], action.id));
    case "drawPass":
      return drawPass(state, token, action.index, now);

    case "setShiriSeconds":
      return setShiriSeconds(state, token, action.seconds);
    case "setShiriLaps":
      return setShiriLaps(state, token, action.laps);
    case "shiriJoin":
      return shiriJoin(state, token);
    case "shiriLeave":
      return shiriLeave(state, token, now);
    case "shiriKick":
      return shiriKick(state, token, tokenByPublicId(state.shiriPlayers ?? [], action.id), now);
    case "shiriPass":
      return shiriPass(state, token, action.turn, now);

    default: {
      const _exhaustive: never = action;
      void _exhaustive;
      throw new EngineError("未知のアクションです");
    }
  }
}
