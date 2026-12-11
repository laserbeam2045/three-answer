"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Action, RedactedState } from "@/lib/types";

const TOKEN_KEY = "ta-token";
const NAME_KEY = "ta-name";

function randomToken(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let s = "";
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  for (const b of arr) s += chars[b % chars.length];
  return s;
}

/** 操作の ID（送り直しで二重に反映しないため） */
function randomId(): string {
  return randomToken().slice(0, 16);
}

/** 状態取得（ポーリング）を打ち切るまでの時間。ふだんは0.1秒前後で返る */
const POLL_TIMEOUT_MS = 3000;
/** 操作の送信を打ち切って送り直すまでの時間と、送る回数。答えの判定（AI を含む）はふだん0.3秒以内 */
const ACTION_TIMEOUT_MS = 4000;
const ACTION_ATTEMPTS = 3;
/** お絵描きレースの判定（AI が絵を見る）を打ち切るまでの時間 */
const DRAW_TIMEOUT_MS = 15000;

/** 一定時間で打ち切る fetch。たまに接続が十数秒つながらないことがあるため */
async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function getLocalToken(): string {
  if (typeof window === "undefined") return "";
  let t = localStorage.getItem(TOKEN_KEY);
  if (!t) {
    t = randomToken();
    localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

export function getLocalName(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(NAME_KEY) ?? "";
}

export function setLocalName(name: string): void {
  localStorage.setItem(NAME_KEY, name);
}

export type DrawSubmitResult =
  | { ok: true; guesses: string[]; correct: boolean; guess?: string | null; ai?: boolean; text?: boolean }
  | { ok: false; error: string; status: number };

export type ShiriPostResult = { ok: true; text: boolean } | { ok: false; error: string; status: number };

export interface UseRoomResult {
  state: RedactedState | null;
  fatalError: string | null;
  actionError: string | null;
  /** サーバーに接続できないときの理由（利用上限など）。つながったら null に戻る */
  connectionError: string | null;
  send: (action: Action) => Promise<boolean>;
  /**
   * お絵描きレース: 描いた絵を AI に見せる（image が null なら、何も描いていないことをほかの人に伝えるだけ）。
   * 返り値は AI の答えと、当ててもらえたか。送れなかったときは error
   */
  drawSubmit: (index: number, image: string | null) => Promise<DrawSubmitResult>;
  /**
   * 絵しりとり: 描いている途中の絵（live）か、描き終えた絵と言葉（submit）を送る。
   * submit で文字が書かれていたら text: true（受け付けられない）
   */
  shiriPost: (body: { kind: "live" | "submit"; turn: number; image: string | null; word?: string }) => Promise<ShiriPostResult>;
  /** サーバー時刻に補正した現在時刻 */
  nowServer: () => number;
  spectatorReveal: boolean;
  setSpectatorReveal: (b: boolean) => void;
}

export function useRoom(roomId: string): UseRoomResult {
  const [state, setState] = useState<RedactedState | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [spectatorReveal, setSpectatorReveal] = useState(false);

  const tokenRef = useRef<string>("");
  const offsetRef = useRef<number>(0);
  const stateRef = useRef<RedactedState | null>(null);
  const inFlightRef = useRef(false);
  const revealRef = useRef(false);
  revealRef.current = spectatorReveal;
  // 送信中アクションの楽観的反映（サーバー応答前にUIへ反映し、応答が来たら上書き）
  const pendingRef = useRef<Action[]>([]);

  const applyOptimistic = (s: RedactedState, action: Action): RedactedState => {
    switch (action.type) {
      case "select":
        if (s.phase === "question" && s.mySelection && !s.mySelection.locked) {
          return { ...s, mySelection: { ...s.mySelection, cardIndex: action.cardIndex } };
        }
        return s;
      case "lock":
        if (s.phase === "question" && s.mySelection) {
          return { ...s, mySelection: { ...s.mySelection, locked: true } };
        }
        return s;
      case "unlock":
        if (s.phase === "question" && s.mySelection) {
          return { ...s, mySelection: { ...s.mySelection, locked: false } };
        }
        return s;
      case "selectSet":
        return { ...s, setId: action.setId };
      case "setAnswerSeconds":
        return { ...s, settings: { ...s.settings, answerSeconds: action.seconds } };
      case "setBomberSeconds":
        return { ...s, settings: { ...s.settings, bomberSecondsPerAnswer: action.seconds } };
      case "setMojiSeconds":
        return { ...s, settings: { ...s.settings, mojiSeconds: action.seconds } };
      case "setMojiRate":
        return { ...s, settings: { ...s.settings, mojiRateMin: action.min, mojiRateMax: action.max } };
      case "setDrawSeconds":
        return { ...s, settings: { ...s.settings, drawSeconds: action.seconds }, draw: { ...s.draw, seconds: action.seconds } };
      case "setShiriSeconds":
        return { ...s, settings: { ...s.settings, shiriSeconds: action.seconds }, shiri: { ...s.shiri, seconds: action.seconds } };
      case "setShiriLaps":
        return { ...s, settings: { ...s.settings, shiriLaps: action.laps }, shiri: { ...s.shiri, laps: action.laps } };
      case "setWikiRounds":
        return { ...s, settings: { ...s.settings, wikiRounds: action.rounds }, wiki: { ...s.wiki, rounds: action.rounds } };
      case "mojiLock":
        if (s.phase === "question" && s.moji.round) {
          return { ...s, moji: { ...s.moji, round: { ...s.moji.round, myLocked: action.locked } } };
        }
        return s;
      case "setMode":
        return s.mode === action.mode ? s : { ...s, mode: action.mode, setId: null };
      default:
        return s;
    }
  };

  const withPendingOverlay = (s: RedactedState): RedactedState =>
    pendingRef.current.reduce(applyOptimistic, s);

  // 前回受け取った状態（JSON）。ポーリングで同じ内容が返ってきたときは画面を描き直さない
  const lastJsonRef = useRef<string | null>(null);
  const acceptState = useCallback((s: RedactedState, serverNow: number, json?: string) => {
    const sample = serverNow - Date.now();
    offsetRef.current =
      offsetRef.current === 0 ? sample : offsetRef.current * 0.7 + sample * 0.3;
    if (stateRef.current && s.v < stateRef.current.v) return;
    if (json !== undefined && json === lastJsonRef.current && pendingRef.current.length === 0) return;
    lastJsonRef.current = json ?? null;
    stateRef.current = s;
    setState(withPendingOverlay(s));
  }, []);

  const poll = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const visible =
        typeof document !== "undefined" && document.visibilityState === "visible" ? "1" : "0";
      const reveal = revealRef.current ? "&reveal=1" : "";
      // 未登録クライアントの初回登録時に使われる表示名（登録済みなら無視される）
      const localName = getLocalName();
      const nameParam = localName ? `&name=${encodeURIComponent(localName)}` : "";
      // 詰まった1回のせいで次のポーリングが止まらないよう、一定時間で打ち切る
      const res = await fetchWithTimeout(
        `/api/rooms/${roomId}?token=${tokenRef.current}&visible=${visible}${reveal}${nameParam}`,
        { cache: "no-store" },
        POLL_TIMEOUT_MS
      );
      if (res.status === 404) {
        setFatalError("ルームが見つかりません。URLを確認してください。");
        return;
      }
      if (!res.ok) {
        // サーバー側の保存先に接続できない（利用上限など）ときは理由を出す。ほかの一時的なエラーは次のポーリングへ
        if (res.status === 503) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          setConnectionError(data?.error ?? "サーバーとの通信に失敗しました。");
        }
        return;
      }
      const data = (await res.json()) as { state: RedactedState; serverNow: number };
      setConnectionError(null);
      acceptState(data.state, data.serverNow, JSON.stringify(data.state));
    } catch {
      // ネットワーク断は無視（次のポーリングで回復）
    } finally {
      inFlightRef.current = false;
    }
  }, [roomId, acceptState]);

  useEffect(() => {
    tokenRef.current = getLocalToken();
    void poll();
    // ポーリングの間隔。保存先（Redis）の月間リクエスト数を節約するため、すぐには変わらない画面ほど空ける。
    // - ファイブボンバーの回答中: 爆弾が素早く回るので約0.5秒
    // - ひと文字リーグの回答中: ほかの人の「決定」がすぐ見えるよう約0.7秒（黒ひげWiki一発の出題中も、公開・解答がすぐ見えるよう同じ）
    // - ロビー・結果画面: 約1.5秒
    // - それ以外: 約1秒
    // - タブを裏に回しているとき: 5秒（15秒通信が無いと自動で外れる判定に間に合う間隔）
    let lastPollAt = 0;
    const interval = setInterval(() => {
      const s = stateRef.current;
      const hidden = document.visibilityState !== "visible";
      const gap = hidden
        ? 5000
        : s?.mode === "bomber" && s.phase === "question"
          ? 450
          : (s?.mode === "moji" || s?.mode === "wiki") && s.phase === "question"
            ? 700
            : s?.phase === "lobby" || s?.phase === "results"
            ? 1500
            : 950;
      const now = Date.now();
      if (now - lastPollAt < gap) return;
      lastPollAt = now;
      void poll();
    }, 250);
    const onVis = () => void poll();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [poll]);

  const send = useCallback(
    async (action: Action): Promise<boolean> => {
      // 楽観的反映: サーバー応答を待たず即座にUIへ
      pendingRef.current.push(action);
      if (stateRef.current) setState(withPendingOverlay(stateRef.current));
      const removePending = () => {
        const i = pendingRef.current.indexOf(action);
        if (i !== -1) pendingRef.current.splice(i, 1);
      };
      try {
        // 通信がたまに詰まる（接続が十数秒つながらない）ことがあるので、一定時間で打ち切って送り直す。
        // 同じ操作 ID を付けて送るので、最初の送信が実は届いていても二重には反映されない
        const actionId = randomId();
        const body = JSON.stringify({ token: tokenRef.current, action, actionId });
        let res: Response | null = null;
        for (let attempt = 0; attempt < ACTION_ATTEMPTS && !res; attempt++) {
          try {
            res = await fetchWithTimeout(`/api/rooms/${roomId}/actions`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body,
            }, ACTION_TIMEOUT_MS);
          } catch (e) {
            if (attempt === ACTION_ATTEMPTS - 1) throw e;
          }
        }
        if (!res) throw new Error("送信できませんでした");
        if (res.status === 404) {
          removePending();
          setFatalError("ルームが見つかりません。");
          return false;
        }
        const data = (await res.json()) as
          | { state: RedactedState; serverNow: number }
          | { error: string };
        removePending();
        if (!res.ok) {
          const msg = "error" in data ? data.error : "操作に失敗しました";
          setActionError(msg);
          setTimeout(() => setActionError(null), 3000);
          // 楽観的反映を巻き戻す（最新のサーバー状態で再描画 + 再ポーリング）
          if (stateRef.current) setState(withPendingOverlay(stateRef.current));
          void poll();
          return false;
        }
        if ("state" in data) acceptState(data.state, data.serverNow);
        return true;
      } catch {
        removePending();
        setActionError("通信エラーが発生しました");
        setTimeout(() => setActionError(null), 3000);
        if (stateRef.current) setState(withPendingOverlay(stateRef.current));
        return false;
      }
    },
    [roomId, poll, acceptState]
  );

  const drawSubmit = useCallback(
    async (index: number, image: string | null): Promise<DrawSubmitResult> => {
      try {
        // AI の判定を待つので、ふつうの操作より長めに待つ（送り直しはしない。次に指を離したときに送り直される）
        const res = await fetchWithTimeout(
          `/api/rooms/${roomId}/draw`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: tokenRef.current, index, image }),
          },
          DRAW_TIMEOUT_MS
        );
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          state?: RedactedState;
          serverNow?: number;
          result?: { guesses: string[]; correct: boolean; guess?: string | null; ai?: boolean; text?: boolean };
        };
        if (!res.ok || !data.result) return { ok: false, error: data.error ?? "AI に絵を見せられませんでした", status: res.status };
        if (data.state && data.serverNow) acceptState(data.state, data.serverNow);
        return { ok: true, ...data.result };
      } catch {
        return { ok: false, error: "通信エラーが発生しました", status: 0 };
      }
    },
    [roomId, acceptState]
  );

  const shiriPost = useCallback(
    async (body: { kind: "live" | "submit"; turn: number; image: string | null; word?: string }): Promise<ShiriPostResult> => {
      try {
        const res = await fetchWithTimeout(
          `/api/rooms/${roomId}/shiri`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: tokenRef.current, ...body }),
          },
          DRAW_TIMEOUT_MS
        );
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          state?: RedactedState;
          serverNow?: number;
          result?: { text?: boolean };
        };
        if (!res.ok) return { ok: false, error: data.error ?? "絵を送れませんでした", status: res.status };
        if (data.state && data.serverNow) acceptState(data.state, data.serverNow);
        return { ok: true, text: !!data.result?.text };
      } catch {
        return { ok: false, error: "通信エラーが発生しました", status: 0 };
      }
    },
    [roomId, acceptState]
  );

  const nowServer = useCallback(() => Date.now() + offsetRef.current, []);

  return { state, fatalError, actionError, connectionError, send, drawSubmit, shiriPost, nowServer, spectatorReveal, setSpectatorReveal };
}
