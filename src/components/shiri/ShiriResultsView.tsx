"use client";

import { useEffect, useState } from "react";
import Confetti from "@/components/Confetti";
import OrnateTitle from "@/components/OrnateTitle";
import type { UseRoomResult } from "@/hooks/useRoom";
import type { ShiriPicture } from "@/lib/types";
import PictureZoom, { zoomOrigin } from "@/components/draw/PictureZoom";

/** 絵しりとりの結果。しりとりのつながりを順に見せる */
export default function ShiriResultsView({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  const [busy, setBusy] = useState(false);
  const [images, setImages] = useState<Record<number, string> | null>(null);
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  const roomId = state?.roomId;
  const game = state?.shiri.game ?? null;

  useEffect(() => {
    if (!roomId || !game) return;
    let stopped = false;
    void (async () => {
      try {
        const res = await fetch(`/api/rooms/${roomId}/shiri?kind=all&game=${game}`, { cache: "no-store" });
        const data = (await res.json()) as { pictures?: ShiriPicture[] };
        if (!stopped) setImages(Object.fromEntries((data.pictures ?? []).map((p) => [p.turn, p.image])));
      } catch {
        if (!stopped) setImages({});
      }
    })();
    return () => {
      stopped = true;
    };
  }, [roomId, game]);

  // 拡大したまま前後の絵へ切り替えたら、後ろの一覧もその絵が見える所までスクロールしておく
  useEffect(() => {
    if (zoomAt === null) return;
    document.querySelector(`[data-zoom-key="shiri-res-${zoomAt}"]`)?.scrollIntoView({ block: "nearest" });
  }, [zoomAt]);

  if (!state) return null;
  const chain = state.shiri.chain ?? [];
  const score = state.shiri.score ?? { linked: 0, links: 0 };
  const perfect = score.links > 0 && score.linked === score.links;
  const canBack = state.shiri.isPlayer || state.you.isHost;
  // 絵のある手番（拡大中は左右のスワイプでこの順に切り替える）
  const drawn = chain.filter((c) => c.word !== null);
  const zoom = zoomAt !== null ? drawn.find((c) => c.turn === zoomAt) ?? null : null;
  const zoomIndex = zoom ? drawn.indexOf(zoom) : -1;

  const onBack = async () => {
    if (busy || !canBack) return;
    setBusy(true);
    await send({ type: "backToLobby" });
    setBusy(false);
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 space-y-8">
      {perfect && <Confetti fireKey="shiri-results" intensity={2} />}

      <section className="text-center flex flex-col items-center gap-2">
        <OrnateTitle className="mb-2">答え合わせ</OrnateTitle>
        <p className="pop-in font-display text-4xl sm:text-5xl font-extrabold text-gilt tabular-nums">
          {score.linked}
          <span className="text-xl text-muted font-sans mx-1">/</span>
          {score.links}
        </p>
        <p className="text-sm text-ink">{perfect ? "全部つながりました！" : score.links === 0 ? "絵が1枚もありませんでした" : "つながりました"}</p>
      </section>

      <section>
        <ol className="flex flex-col items-stretch">
          <li className="mx-auto slot px-5 py-2 text-center">
            <p className="text-[11px] text-muted">はじまり</p>
            <p className="font-display text-xl font-extrabold text-gilt">{state.shiri.startWord}</p>
          </li>
          {chain.map((c) => (
            <li key={c.turn} className="flex flex-col items-center">
              {/* つなぎ目 */}
              {c.word !== null ? (
                <div className={`my-1.5 flex items-center gap-2 text-sm font-bold ${c.linked ? "text-player-c" : "text-crimson"}`}>
                  <span className="w-px h-4 bg-current opacity-50" aria-hidden />
                  <span className="rounded-full border border-current px-2.5 py-0.5 tabular-nums">
                    「{c.from}」→「{c.to}」 {c.linked ? "○ つながった" : "× つながらず"}
                  </span>
                  <span className="w-px h-4 bg-current opacity-50" aria-hidden />
                </div>
              ) : (
                <div className="my-1.5 w-px h-4 bg-line" aria-hidden />
              )}

              {c.word === null ? (
                <div className="w-full max-w-md slot px-4 py-2 text-center text-xs text-muted opacity-70">
                  {c.turn + 1}枚目 {c.name}さん（時間切れ・パスで描かずに回しました）
                </div>
              ) : (
                <div className={`w-full max-w-md slot ${c.isYou ? "slot-you" : ""} p-2 flex items-center gap-3`}>
                  <button
                    type="button"
                    data-zoom-key={`shiri-res-${c.turn}`}
                    onClick={() => setZoomAt(c.turn)}
                    className="w-28 sm:w-36 shrink-0 aspect-square rounded-md bg-white overflow-hidden cursor-zoom-in flex items-center justify-center"
                    aria-label={`${c.name}さんの「${c.word}」を拡大`}
                  >
                    {images === null ? (
                      <span className="text-[10px] text-neutral-400 animate-pulse">読み込み中…</span>
                    ) : images[c.turn] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={images[c.turn]} alt={c.word} className="w-full h-full object-contain" loading="lazy" draggable={false} />
                    ) : (
                      <span className="text-[10px] text-neutral-400">絵が見つかりません</span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] text-muted">
                      {c.turn + 1}枚目 ・ {c.name}さん{c.isYou && "（あなた）"}
                    </p>
                    <p className="font-display text-2xl sm:text-3xl font-extrabold text-gilt break-all leading-tight">{c.word}</p>
                    {c.guess && <p className="text-xs text-muted mt-1">AI には「{c.guess}」に見えた</p>}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col items-center gap-2 pb-6">
        <button type="button" disabled={!canBack || busy} onClick={onBack} className="btn-gold text-lg px-8 py-3">
          ロビーに戻る
        </button>
        {!canBack && <p className="text-xs text-muted">観戦者はロビーに戻す操作はできません</p>}
      </section>

      {zoom && zoom.word && (
        <PictureZoom
          itemKey={`shiri-res-${zoom.turn}`}
          image={images?.[zoom.turn] ?? null}
          title={zoom.word}
          lines={[`${zoom.turn + 1}枚目 ・ ${zoom.name}さんの絵`, zoom.guess ? `AI には「${zoom.guess}」に見えた` : ""].filter(Boolean)}
          position={{ index: zoomIndex, count: drawn.length }}
          onNavigate={(dir) => {
            const next = drawn[zoomIndex + dir];
            if (next) setZoomAt(next.turn);
          }}
          save={{
            fileName: `絵しりとり_${zoom.turn + 1}_${zoom.word}_${zoom.name}.png`.replace(/[\\/:*?"<>|\s]+/g, "_"),
            card: {
              title: `「${zoom.word}」`,
              lines: [
                `${zoom.name}さんの作品（${zoom.turn + 1}枚目）`,
                [
                  zoom.linked ? `「${zoom.from}」からつながった` : `「${zoom.from}」からつながらず`,
                  zoom.guess ? `AI には「${zoom.guess}」に見えた` : "",
                ]
                  .filter(Boolean)
                  .join(" ・ "),
              ],
              footer: `Three Answer ・ 絵しりとり ・ ${new Date().toLocaleDateString("ja-JP")}`,
            },
          }}
          getOrigin={() => zoomOrigin(`shiri-res-${zoom.turn}`)}
          onClose={() => setZoomAt(null)}
        />
      )}
    </div>
  );
}
