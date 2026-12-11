"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import TimerBar from "@/components/TimerBar";
import type { UseRoomResult } from "@/hooks/useRoom";
import { useTimer } from "@/hooks/useTimer";
import { cleanShiriWord, firstKana, lastKana, SHIRI_LIVE_INTERVAL_MS, SHIRI_POLL_MS, shiriWordError } from "@/lib/shiri/constants";
import type { ShiriPicture } from "@/lib/types";
import DrawCanvas, { strokesToDataUrl, type Stroke } from "@/components/draw/DrawCanvas";
import PictureZoom, { zoomOrigin } from "@/components/draw/PictureZoom";

/** ゲーム中に、前の絵（一番新しい描き終えた絵）と、描いている途中の絵を読み直す */
function useShiriPictures(roomId: string, game: number | null, pictures: number) {
  const [view, setView] = useState<{ latest: ShiriPicture | null; live: { turn: number; image: string | null } | null }>({ latest: null, live: null });
  useEffect(() => {
    if (!game) return;
    let stopped = false;
    let busy = false;
    const load = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const res = await fetch(`/api/rooms/${roomId}/shiri?kind=view&game=${game}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as typeof view;
        if (!stopped) setView({ latest: data.latest ?? null, live: data.live ?? null });
      } catch {
        // 次の読み直しで回復する
      } finally {
        busy = false;
      }
    };
    void load();
    const t = setInterval(load, SHIRI_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
    // pictures が増えたら（次の人の番になったら）すぐ読み直す
  }, [roomId, game, pictures]);
  return view;
}

/** 前の絵などを、タップで拡大できる枠に入れて出す */
function PictureBox({
  zoomKey,
  image,
  empty,
  onZoom,
  className = "",
}: {
  zoomKey: string;
  image: string | null;
  empty: string;
  onZoom: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-zoom-key={zoomKey}
      onClick={image ? onZoom : undefined}
      aria-label={image ? "絵を拡大" : empty}
      className={`relative w-full aspect-square rounded-xl bg-white overflow-hidden flex items-center justify-center ${image ? "cursor-zoom-in" : "cursor-default"} ${className}`}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="w-full h-full object-contain" draggable={false} />
      ) : (
        <span className="text-xs text-neutral-400 px-2 text-center">{empty}</span>
      )}
    </button>
  );
}

/** 絵しりとりの画面（ゲーム中） */
export default function ShiriTurnView({ room }: { room: UseRoomResult }) {
  const { state, send, shiriPost, nowServer } = room;
  const shiri = state?.shiri;
  const turn = shiri?.turn ?? 0;
  const myTurn = !!shiri?.drawer?.isYou;
  const { latest, live } = useShiriPictures(state?.roomId ?? "", shiri?.game ?? null, shiri?.pictures ?? 0);
  const { remainingMs } = useTimer(state?.timer ?? null, nowServer);

  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [word, setWord] = useState("");
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ kind: "text" | "error"; text: string } | null>(null);
  const [zoom, setZoom] = useState<"prev" | "live" | null>(null);
  const submittedTurn = useRef<number | null>(null);

  // 手番が変わったら描き直す
  useEffect(() => {
    setStrokes([]);
    setWord("");
    setTouched(false);
    setMessage(null);
    setSending(false);
    submittedTurn.current = null;
  }, [turn]);

  // 描いている間は文字選択・長押しメニューを止める（入力欄は除く）
  useEffect(() => {
    if (!myTurn) return;
    document.body.classList.add("draw-racing");
    return () => document.body.classList.remove("draw-racing");
  }, [myTurn]);

  // 描いている途中の絵を送る（1つずつ。送っている間に描き足した分は、返ってきてから最新の絵を送る）
  const busyRef = useRef(false);
  const queuedRef = useRef<Stroke[] | null>(null);
  const lastSentRef = useRef(0);
  const turnRef = useRef(turn);
  turnRef.current = turn;
  const sendLive = useCallback(
    async (next: Stroke[]) => {
      if (busyRef.current) {
        queuedRef.current = next;
        return;
      }
      busyRef.current = true;
      let current: Stroke[] | null = next;
      const t = turnRef.current;
      while (current && turnRef.current === t) {
        const wait = lastSentRef.current + SHIRI_LIVE_INTERVAL_MS + 50 - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (queuedRef.current) {
          current = queuedRef.current;
          queuedRef.current = null;
        }
        lastSentRef.current = Date.now();
        await shiriPost({ kind: "live", turn: t, image: strokesToDataUrl(current) });
        current = queuedRef.current;
        queuedRef.current = null;
      }
      busyRef.current = false;
    },
    [shiriPost]
  );

  const wordError = shiriWordError(word);
  const canSubmit = myTurn && strokes.length > 0 && !wordError && !sending;

  const submit = useCallback(async () => {
    if (!canSubmit || submittedTurn.current === turn) return;
    const image = strokesToDataUrl(strokes);
    if (!image) return;
    submittedTurn.current = turn;
    setSending(true);
    setMessage(null);
    const r = await shiriPost({ kind: "submit", turn, image, word });
    if (turnRef.current !== turn) return;
    setSending(false);
    if (r.ok && r.text) {
      submittedTurn.current = null;
      setMessage({ kind: "text", text: "文字が書かれています。文字を消して、絵だけで描いてください" });
    } else if (!r.ok) {
      submittedTurn.current = null;
      setMessage({ kind: "error", text: r.error });
    }
  }, [canSubmit, turn, strokes, word, shiriPost]);

  // 時間切れの直前に、描けていて言葉も入っていれば自動で送る
  useEffect(() => {
    if (myTurn && state?.timer && remainingMs > 0 && remainingMs < 2500 && canSubmit && submittedTurn.current !== turn) void submit();
  }, [myTurn, state?.timer, remainingMs, canSubmit, submit, turn]);

  if (!state || !shiri) return null;

  const addStroke = (s: Stroke) => {
    const next = [...strokes, s];
    setStrokes(next);
    setMessage(null);
    void sendLive(next);
  };
  const undo = () => {
    if (strokes.length === 0) return;
    const next = strokes.slice(0, -1);
    setStrokes(next);
    void sendLive(next);
  };
  const clear = () => {
    if (strokes.length === 0) return;
    setStrokes([]);
    void sendLive([]);
  };
  const pass = () => void send({ type: "shiriPass", turn });

  const prevImage = latest?.image ?? null;
  const liveImage = live && live.turn === turn ? live.image : null;
  const drawerName = shiri.drawer?.name ?? "";
  const clean = cleanShiriWord(word);
  const lowTime = remainingMs > 0 && remainingMs <= 10_000;

  const startCard = (
    <div className="w-full aspect-square rounded-xl border border-gold-3 bg-panel-2 flex flex-col items-center justify-center gap-1 sm:gap-2 p-2 sm:p-4 text-center">
      <p className="text-xs text-muted">最初の言葉</p>
      <p className="font-display text-xl sm:text-3xl lg:text-4xl font-extrabold text-gilt whitespace-nowrap">{shiri.startWord}</p>
      <p className="text-xs sm:text-sm">
        「<strong className="text-gold-2 text-lg">{lastKana(shiri.startWord)}</strong>」から始まるもの
      </p>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-5xl px-3 sm:px-6 py-3 sm:py-5 flex flex-col gap-3">
      <TimerBar room={room} />

      {/* 順番 */}
      <div className="flex items-center gap-2 overflow-x-auto -mx-1 px-1 pb-0.5 text-xs whitespace-nowrap" aria-label="描く順番">
        <span className="shrink-0 text-muted">順番</span>
        <span className={`shrink-0 rounded-full px-2.5 py-1 font-bold ${myTurn ? "bg-gold text-black" : "bg-gold/20 text-gold-2"}`}>
          ✎ {drawerName}
          {myTurn && "（あなた）"}
        </span>
        {shiri.upcoming.map((p, i) => (
          <span key={`${p.id}-${i}`} className="shrink-0 flex items-center gap-2 text-muted">
            <span aria-hidden>›</span>
            <span className={p.isYou ? "text-gold-2 font-bold" : ""}>
              {p.name}
              {p.isYou && "（あなた）"}
            </span>
          </span>
        ))}
      </div>

      {myTurn ? (
        <div className="flex flex-col lg:flex-row gap-4 lg:items-start">
          {/* 前の絵 */}
          <section className="w-full lg:w-72 shrink-0 flex flex-row lg:flex-col gap-3 items-center lg:items-stretch">
            <div className="w-28 sm:w-36 lg:w-full shrink-0">
              {prevImage ? (
                <PictureBox zoomKey="shiri-prev" image={prevImage} empty="" onZoom={() => setZoom("prev")} />
              ) : (
                startCard
              )}
            </div>
            <p className="text-sm leading-relaxed min-w-0">
              {prevImage ? (
                <>
                  <strong className="text-gold-2">前の人の絵</strong>です。何の絵かを考えて、その<strong className="text-gold-2">最後の文字から始まるもの</strong>を描きましょう。
                  <span className="block text-xs text-muted mt-1">絵をタップすると大きく見られます</span>
                </>
              ) : (
                <>
                  あなたが最初です。「{shiri.startWord}」の「<strong className="text-gold-2">{lastKana(shiri.startWord)}</strong>」から始まるものを描きましょう。
                </>
              )}
            </p>
          </section>

          {/* 自分のキャンバス */}
          <section className="w-full lg:w-[28rem] shrink-0 mx-auto flex flex-col gap-2">
            <DrawCanvas strokes={strokes} onStroke={addStroke} disabled={sending} />
            <div className="flex gap-2">
              <button type="button" onClick={undo} disabled={sending || strokes.length === 0} className="btn-ghost flex-1 py-2 text-sm">
                ↶ 戻す
              </button>
              <button type="button" onClick={clear} disabled={sending || strokes.length === 0} className="btn-ghost flex-1 py-2 text-sm">
                全部消す
              </button>
              <button type="button" onClick={pass} disabled={sending} className="btn-ghost flex-1 py-2 text-sm">
                パス
              </button>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">何を描いた？（ひらがな・カタカナ。最後までほかの人には見えません）</span>
              <input
                value={word}
                onChange={(e) => setWord(e.target.value)}
                onBlur={() => setTouched(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) void submit();
                }}
                placeholder="例: りんご"
                maxLength={20}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="send"
                className="field w-full px-3 py-2 text-lg"
              />
            </label>
            <p className="text-xs min-h-[1.25em]" aria-live="polite">
              {word && wordError && touched ? (
                <span className="text-crimson">{wordError}</span>
              ) : !wordError ? (
                <span className="text-muted">
                  「{firstKana(clean)}」から始まって「{lastKana(clean)}」で終わる言葉。次の人は「{lastKana(clean)}」から描きます
                </span>
              ) : null}
            </p>
            {message && <p className={`text-sm font-bold ${message.kind === "text" ? "text-crimson" : "text-crimson"}`}>{message.text}</p>}
            {lowTime && !canSubmit && <p className="text-xs text-player-a font-bold">絵と言葉がそろわないまま時間切れになると、描かずに次の人へ回ります</p>}
            <button type="button" onClick={() => void submit()} disabled={!canSubmit} className="btn-gold py-3 text-base tracking-widest">
              {sending ? "確かめています…" : "描けた！次の人へ"}
            </button>
          </section>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row gap-4 sm:items-start">
          <section className="flex-1 min-w-0 flex flex-col gap-2 max-w-md mx-auto w-full">
            <p className="text-sm text-center">
              <strong className="text-gold-2">{drawerName}</strong>さんが描いています
            </p>
            <PictureBox zoomKey="shiri-live" image={liveImage} empty="まだ描いていません" onZoom={() => setZoom("live")} />
            {shiri.upcoming[0]?.isYou && <p className="text-sm text-center text-gold-2 font-bold">次はあなたの番です。この絵の最後の文字から始まるものを描きます</p>}
          </section>
          <section className="w-full sm:w-48 shrink-0 flex flex-row sm:flex-col gap-3 items-center sm:items-stretch">
            <div className="w-24 sm:w-full shrink-0">
              {prevImage ? <PictureBox zoomKey="shiri-prev" image={prevImage} empty="" onZoom={() => setZoom("prev")} /> : startCard}
            </div>
            <p className="text-xs text-muted">{prevImage ? `${drawerName}さんが見ている前の絵` : "最初の言葉から始まります"}</p>
          </section>
        </div>
      )}

      {/* これまで */}
      {shiri.history.length > 0 && (
        <ol className="flex flex-wrap gap-1.5 text-[11px] text-muted justify-center" aria-label="これまでの手番">
          {shiri.history.map((h) => (
            <li key={h.turn} className={`rounded-full px-2 py-0.5 border ${h.skipped ? "border-line opacity-60" : "border-gold-3/60"}`}>
              {h.turn + 1}. {h.name}
              {h.skipped && "（とばし）"}
            </li>
          ))}
          <li className="rounded-full px-2 py-0.5 border border-gold text-gold-2">
            {turn + 1}. {drawerName}…
          </li>
          <li className="px-1 py-0.5">
            全{shiri.totalTurns}枚
          </li>
        </ol>
      )}

      <div className="flex justify-center">
        {shiri.isPlayer ? (
          <button type="button" onClick={() => void send({ type: "shiriLeave" })} className="text-xs text-muted hover:text-ink underline">
            ゲームから抜ける
          </button>
        ) : (
          <button
            type="button"
            disabled={shiri.players.length >= shiri.maxPlayers}
            onClick={() => void send({ type: "shiriJoin" })}
            className="btn-gold px-5 py-1.5 text-sm"
          >
            {shiri.players.length >= shiri.maxPlayers ? "満員です" : "途中参加する（最後に回ってきます）"}
          </button>
        )}
      </div>

      {zoom && (
        <PictureZoom
          itemKey={zoom}
          image={zoom === "prev" ? prevImage : liveImage}
          title={zoom === "prev" ? "前の絵" : `${drawerName}さんが描いている絵`}
          getOrigin={() => zoomOrigin(zoom === "prev" ? "shiri-prev" : "shiri-live")}
          onClose={() => setZoom(null)}
        />
      )}
    </div>
  );
}
