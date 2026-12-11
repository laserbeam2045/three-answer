"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import TimerBar from "@/components/TimerBar";
import type { UseRoomResult } from "@/hooks/useRoom";
import { DRAW_LIVE_POLL_MS, DRAW_MIN_INTERVAL_MS } from "@/lib/draw/constants";
import DrawCanvas, { strokesToDataUrl, type Stroke } from "./DrawCanvas";
import PictureZoom, { zoomOrigin } from "./PictureZoom";

interface LiveEntry {
  id: string;
  index: number;
  prompt: string;
  image: string | null;
  guesses: string[];
  at: number;
}

/** レース中に、みんながいま描いている絵を読み直す */
function useLiveDrawings(roomId: string, game: number | null): Record<string, LiveEntry> {
  const [live, setLive] = useState<Record<string, LiveEntry>>({});
  useEffect(() => {
    if (!game) return;
    let stopped = false;
    let busy = false;
    const load = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const res = await fetch(`/api/rooms/${roomId}/draw?kind=live&game=${game}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { live?: LiveEntry[] };
        if (!stopped) setLive(Object.fromEntries((data.live ?? []).map((e) => [e.id, e])));
      } catch {
        // 次の読み直しで回復する
      } finally {
        busy = false;
      }
    };
    void load();
    const t = setInterval(load, DRAW_LIVE_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [roomId, game]);
  return live;
}

type Verdict =
  | { kind: "thinking" }
  | { kind: "guesses"; guesses: string[] }
  | { kind: "text" }
  | { kind: "error"; message: string }
  | null;

/** お絵描きレースの画面（レース中） */
export default function DrawRaceView({ room }: { room: UseRoomResult }) {
  const { state, send, drawSubmit } = room;
  const mine = state?.draw.mine ?? null;
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [verdict, setVerdict] = useState<Verdict>(null);
  /** 拡大して見ている人の公開 ID（拡大中も絵は描き足されるたびに変わる） */
  const [zoomId, setZoomId] = useState<string | null>(null);

  // 描いている途中に文字が選択されたり、長押しのメニューが出たりしないよう、レース中は画面全体の文字選択を止める
  useEffect(() => {
    document.body.classList.add("draw-racing");
    return () => document.body.classList.remove("draw-racing");
  }, []);
  const [hit, setHit] = useState<{ prompt: string; guess: string; ai: boolean; seq: number } | null>(null);
  const live = useLiveDrawings(state?.roomId ?? "", state?.draw.game ?? null);

  // 送信は1つずつ。送っている間に描き足した分は、返ってきてから最新の絵をまとめて送る
  const indexRef = useRef<number | null>(mine?.index ?? null);
  const promptRef = useRef<string>(mine?.prompt ?? "");
  const busyRef = useRef(false);
  const queuedRef = useRef<Stroke[] | null>(null);
  const lastSentRef = useRef(0);
  indexRef.current = mine?.index ?? null;
  promptRef.current = mine?.prompt ?? "";

  // お題が変わったら（当たり・パス）キャンバスを消す
  useEffect(() => {
    setStrokes([]);
    setVerdict(null);
    queuedRef.current = null;
  }, [mine?.index]);

  useEffect(() => {
    if (!hit) return;
    const t = setTimeout(() => setHit(null), 1600);
    return () => clearTimeout(t);
  }, [hit]);

  const submit = useCallback(
    async (next: Stroke[]) => {
      if (busyRef.current) {
        queuedRef.current = next;
        return;
      }
      busyRef.current = true;
      let current: Stroke[] | null = next;
      while (current) {
        const index = indexRef.current;
        if (index === null) break;
        // 送る間隔をあける（サーバーが連打を断るので、その前に待つ）。待つ間に描き足されたら、新しい絵を送る
        const wait = lastSentRef.current + DRAW_MIN_INTERVAL_MS + 50 - Date.now();
        if (wait > 0) await new Promise((res) => setTimeout(res, wait));
        if (queuedRef.current) {
          current = queuedRef.current;
          queuedRef.current = null;
        }
        if (indexRef.current !== index) break;
        const image = strokesToDataUrl(current);
        if (image) setVerdict({ kind: "thinking" });
        const prompt = promptRef.current;
        lastSentRef.current = Date.now();
        const r = await drawSubmit(index, image);
        if (r.ok) {
          if (r.correct) {
            setHit({ prompt, guess: r.guess ?? r.guesses[0] ?? "", ai: !!r.ai, seq: Date.now() });
            navigator.vibrate?.([40, 50, 80]);
            queuedRef.current = null;
            break;
          }
          if (image) setVerdict(r.text ? { kind: "text" } : { kind: "guesses", guesses: r.guesses });
        } else if (r.status === 429) {
          // 速すぎた: 少し待って最新の絵で送り直す
          await new Promise((res) => setTimeout(res, 400));
          queuedRef.current ??= current;
        } else if (r.status === 409) {
          // お題が変わった・レースが終わった（画面はポーリングで追いつく）
          queuedRef.current = null;
          setVerdict(null);
          break;
        } else {
          setVerdict({ kind: "error", message: r.error });
        }
        current = queuedRef.current;
        queuedRef.current = null;
        // 送っている間にお題が変わっていたら、前のお題の絵は送らない
        if (indexRef.current !== index) current = null;
      }
      busyRef.current = false;
    },
    [drawSubmit]
  );

  if (!state) return null;
  const isPlayer = state.draw.isPlayer;
  const myIndex = mine?.index ?? Infinity;
  const others = [...state.draw.players].filter((p) => !p.isYou).sort((a, b) => b.cleared - a.cleared);
  /** 並べている人（参加中ならほかの人、観戦中なら全員）。拡大中は左右のスワイプでこの順に切り替える */
  const shown = isPlayer ? others : [...state.draw.players].sort((a, b) => b.cleared - a.cleared);
  const disabled = !mine || mine.finished;

  const addStroke = (s: Stroke) => {
    const next = [...strokes, s];
    setStrokes(next);
    void submit(next);
  };
  const undo = () => {
    if (strokes.length === 0) return;
    const next = strokes.slice(0, -1);
    setStrokes(next);
    setVerdict(null);
    void submit(next);
  };
  const clear = () => {
    if (strokes.length === 0) return;
    setStrokes([]);
    setVerdict(null);
    void submit([]);
  };
  const pass = () => {
    if (!mine || mine.finished) return;
    void send({ type: "drawPass", index: mine.index });
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-3 sm:px-6 py-3 sm:py-5 flex flex-col gap-3">
      <TimerBar room={room} />

      {/* スマホ: 描きながら見えるよう、ほかの人の絵を小さく並べる（大きな絵は下に） */}
      {isPlayer && mine && others.length > 0 && (
        <ul className="lg:hidden flex gap-1.5 overflow-x-auto -mx-1 px-1 pb-0.5" aria-label="ほかの人がいま描いている絵">
          {others.map((p) => {
            const e = live[p.id];
            return (
              <li key={p.id} className="shrink-0 w-[4.5rem] flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => setZoomId(p.id)}
                  data-zoom-key={`live-${p.id}`}
                  aria-label={`${p.name}さんの絵を拡大`}
                  className="relative w-full aspect-square rounded-md bg-white overflow-hidden flex items-center justify-center"
                >
                  {e?.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={e.image} alt={`${p.name}さんの絵`} className="w-full h-full object-contain" draggable={false} />
                  ) : (
                    <span className="text-[9px] text-neutral-400">まだ</span>
                  )}
                  <span className="absolute top-0 right-0 px-1 rounded-bl-md bg-black/70 text-gold-2 text-[10px] font-extrabold tabular-nums">{p.cleared}</span>
                </button>
                <span className="text-[10px] text-center truncate">{p.name}</span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col lg:flex-row gap-4 lg:items-start">
        {/* 自分のキャンバス */}
        {isPlayer && mine && (
          <section className="w-full lg:w-[28rem] shrink-0 mx-auto flex flex-col gap-2">
            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] text-muted leading-none mb-1">{mine.finished ? "" : `お題 ${mine.index + 1}`}</p>
                <p key={mine.index} className="pop-in font-display text-3xl sm:text-4xl font-extrabold text-gilt leading-tight truncate">
                  {mine.finished ? "ぜんぶ描き終えました！" : mine.prompt}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[11px] text-muted leading-none mb-1">当ててもらえた</p>
                <p className="font-display text-3xl font-extrabold text-gold-2 tabular-nums leading-tight">
                  {mine.cleared}
                  <span className="text-xs text-muted font-sans ml-0.5">枚</span>
                </p>
              </div>
            </div>

            <div className="relative">
              <DrawCanvas strokes={strokes} onStroke={addStroke} disabled={disabled} />
              {hit && (
                <div key={hit.seq} className="draw-hit absolute inset-0 rounded-xl flex flex-col items-center justify-center pointer-events-none">
                  <span className="draw-hit-text font-display text-4xl sm:text-5xl font-extrabold">正解！</span>
                  <span className="mt-2 px-3 py-1 rounded-full bg-black/70 text-white text-sm font-bold">
                    AI「{hit.guess}」{hit.ai && <span className="text-[10px] opacity-70 ml-1">（AI判定）</span>}
                  </span>
                </div>
              )}
            </div>

            {/* AI の答え */}
            <div className="min-h-[2.75rem] slot px-3 py-2 flex items-center gap-2 text-sm" aria-live="polite">
              <span className="shrink-0 text-lg" aria-hidden>
                🤖
              </span>
              {verdict?.kind === "thinking" ? (
                <span className="text-muted animate-pulse">AI が見ています…</span>
              ) : verdict?.kind === "guesses" ? (
                verdict.guesses.length > 0 ? (
                  <span className="min-w-0 truncate">
                    {verdict.guesses.map((g, i) => (
                      <span key={i} className={i === 0 ? "font-bold text-ink" : "text-muted"}>
                        {i > 0 && "、"}「{g}」
                      </span>
                    ))}
                    <span className="text-muted">？</span>
                  </span>
                ) : (
                  <span className="text-muted">うーん、まだ分かりません</span>
                )
              ) : verdict?.kind === "text" ? (
                <span className="text-crimson font-bold">文字が書かれています。文字を消して、絵だけで描いてください</span>
              ) : verdict?.kind === "error" ? (
                <span className="text-crimson">{verdict.message}</span>
              ) : (
                <span className="text-muted">指を離すたびに AI が答えます</span>
              )}
            </div>

            <div className="flex gap-2">
              <button type="button" onClick={undo} disabled={disabled || strokes.length === 0} className="btn-ghost flex-1 py-2 text-sm">
                ↶ 戻す
              </button>
              <button type="button" onClick={clear} disabled={disabled || strokes.length === 0} className="btn-ghost flex-1 py-2 text-sm">
                全部消す
              </button>
              <button type="button" onClick={pass} disabled={disabled} className="btn-ghost flex-1 py-2 text-sm">
                パス
              </button>
            </div>
          </section>
        )}

        {/* ほかの人がいま描いている絵 */}
        <section className="flex-1 min-w-0 flex flex-col gap-2">
          <p className="text-xs text-muted text-center lg:text-left">
            {isPlayer ? "ほかの人がいま描いている絵" : "みんながいま描いている絵"}
          </p>
          {shown.length === 0 ? (
            <p className="text-sm text-muted text-center py-6">ほかに参加している人はいません</p>
          ) : (
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {shown.map((p) => {
                const e = live[p.id];
                const showPrompt = !!e && !!e.prompt && (!isPlayer || e.index <= myIndex);
                return (
                  <li key={p.id} className="slot p-1.5 flex flex-col gap-1 min-w-0">
                    <div className="flex items-center gap-1.5 px-0.5 min-w-0">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${p.active ? "bg-player-c" : "bg-muted/50"}`} aria-hidden />
                      <span className="text-xs font-bold truncate min-w-0 flex-1">{p.name}</span>
                      <span className="shrink-0 font-display font-extrabold text-gold-2 tabular-nums text-sm">{p.cleared}</span>
                      <span className="shrink-0 text-[10px] text-muted">枚</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setZoomId(p.id)}
                      data-zoom-key={`live-${p.id}`}
                      aria-label={`${p.name}さんの絵を拡大`}
                      className="aspect-square rounded-lg bg-white overflow-hidden flex items-center justify-center cursor-zoom-in"
                    >
                      {e?.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={e.image} alt={`${p.name}さんの絵`} className="w-full h-full object-contain" draggable={false} />
                      ) : (
                        <span className="text-[11px] text-neutral-400">まだ描いていません</span>
                      )}
                    </button>
                    <p className="text-[10px] text-muted truncate px-0.5 min-h-[1.2em]">
                      {e ? (showPrompt ? `お題「${e.prompt}」` : `お題 ${e.index + 1}（まだ秘密）`) : ""}
                      {e?.image && e.guesses.length > 0 && ` ／ AI「${e.guesses[0]}」？`}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex justify-center mt-1">
            {isPlayer ? (
              <button type="button" onClick={() => void send({ type: "drawLeave" })} className="text-xs text-muted hover:text-ink underline">
                レースから抜ける
              </button>
            ) : (
              <button
                type="button"
                disabled={state.draw.players.length >= state.draw.maxPlayers}
                onClick={() => void send({ type: "drawJoin" })}
                className="btn-gold px-5 py-1.5 text-sm"
              >
                {state.draw.players.length >= state.draw.maxPlayers ? "満員です" : "途中参加する"}
              </button>
            )}
          </div>
        </section>
      </div>

      {zoomId &&
        (() => {
          const p = state.draw.players.find((x) => x.id === zoomId);
          const e = live[zoomId];
          if (!p) return null;
          const showPrompt = !!e && !!e.prompt && (!isPlayer || e.index <= myIndex);
          const at = shown.findIndex((x) => x.id === zoomId);
          return (
            <PictureZoom
              itemKey={`live-${zoomId}`}
              image={e?.image ?? null}
              title={`${p.name}さんの絵`}
              lines={[
                [`${p.cleared}枚クリア`, e ? (showPrompt ? `お題「${e.prompt}」` : `お題 ${e.index + 1}（まだ秘密）`) : ""]
                  .filter(Boolean)
                  .join(" ・ "),
                e?.image && e.guesses.length > 0 ? `AI「${e.guesses.join("」「")}」？` : "",
              ].filter(Boolean)}
              position={at >= 0 ? { index: at, count: shown.length } : undefined}
              onNavigate={(dir) => {
                const next = shown[at + dir];
                if (next) setZoomId(next.id);
              }}
              getOrigin={() => zoomOrigin(`live-${zoomId}`)}
              onClose={() => setZoomId(null)}
            />
          );
        })()}
    </div>
  );
}
