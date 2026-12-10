"use client";

import { useEffect, useState } from "react";
import Confetti from "@/components/Confetti";
import MyStats from "@/components/MyStats";
import OrnateTitle from "@/components/OrnateTitle";
import type { UseRoomResult } from "@/hooks/useRoom";
import type { DrawnPicture } from "@/lib/types";
import PictureZoom, { zoomOrigin } from "./PictureZoom";

const MEDALS = ["🥇", "🥈", "🥉"];

/** お絵描きレースの結果。順位と、AI に当ててもらえた絵 */
export default function DrawResultsView({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  const [busy, setBusy] = useState(false);
  const [pictures, setPictures] = useState<DrawnPicture[] | null>(null);
  const [zoom, setZoom] = useState<{ picture: DrawnPicture; name: string } | null>(null);
  const roomId = state?.roomId;
  const game = state?.draw.game ?? null;

  useEffect(() => {
    if (!roomId || !game) return;
    let stopped = false;
    void (async () => {
      try {
        const res = await fetch(`/api/rooms/${roomId}/draw?kind=done&game=${game}`, { cache: "no-store" });
        const data = (await res.json()) as { pictures?: DrawnPicture[] };
        if (!stopped) setPictures(data.pictures ?? []);
      } catch {
        if (!stopped) setPictures([]);
      }
    })();
    return () => {
      stopped = true;
    };
  }, [roomId, game]);

  if (!state) return null;
  const ranking = state.draw.ranking ?? [];
  const canBack = state.draw.isPlayer || state.you.isHost;
  const me = ranking.find((r) => r.isYou);
  const top = ranking[0];

  const onBack = async () => {
    if (busy || !canBack) return;
    setBusy(true);
    await send({ type: "backToLobby" });
    setBusy(false);
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 space-y-10">
      {me?.rank === 1 && <Confetti fireKey="draw-results" intensity={2} />}

      <section className="text-center flex flex-col items-center gap-2">
        <OrnateTitle className="mb-2">最終結果</OrnateTitle>
        {top && (
          <p className="pop-in font-display text-xl sm:text-2xl font-extrabold text-ink">
            優勝：<span className="text-gilt">{ranking.filter((r) => r.rank === 1).map((r) => r.name).join("・")}</span>さん
          </p>
        )}
        <ol className="w-full max-w-md flex flex-col gap-1.5 mt-3">
          {ranking.map((r) => (
            <li
              key={r.id}
              className={`slot ${r.isYou ? "slot-you" : ""} ${r.rank === 1 ? "gold-glow" : ""} flex items-center gap-3 px-4 py-2.5`}
            >
              <span className="w-8 shrink-0 text-center font-display font-extrabold text-lg text-gold">{MEDALS[r.rank - 1] ?? `${r.rank}位`}</span>
              <span className="font-bold truncate min-w-0 text-left flex-1">
                {r.name}
                {r.isYou && <span className="text-gold font-normal">（あなた）</span>}
              </span>
              <span className="shrink-0 font-display text-2xl font-extrabold text-gilt tabular-nums">{r.cleared}</span>
              <span className="text-muted text-xs">枚</span>
            </li>
          ))}
        </ol>
      </section>

      {me && (
        <MyStats
          stats={[
            { label: "順位", value: me.rank, unit: `/ ${ranking.length}位` },
            { label: "当ててもらえた絵", value: me.cleared, unit: "枚" },
            { label: "パス", value: me.passes, unit: "回" },
          ]}
        />
      )}

      <section>
        <OrnateTitle className="mb-3">当ててもらえた絵</OrnateTitle>
        {pictures !== null && pictures.length > 0 && <p className="text-xs text-muted text-center -mt-1 mb-3">絵をタップすると大きく見られます</p>}
        {pictures === null ? (
          <p className="text-center text-muted text-sm animate-pulse">絵を読み込んでいます…</p>
        ) : pictures.length === 0 ? (
          <p className="text-center text-muted text-sm">当ててもらえた絵はありませんでした</p>
        ) : (
          <div className="space-y-5">
            {ranking
              .map((r) => ({ r, mine: pictures.filter((p) => p.id === r.id) }))
              .filter((x) => x.mine.length > 0)
              .map(({ r, mine }) => (
                <div key={r.id}>
                  <p className="text-sm font-bold mb-2">
                    {r.name}
                    {r.isYou && <span className="text-gold font-normal">（あなた）</span>}
                    <span className="text-muted font-normal text-xs ml-2">{mine.length}枚</span>
                  </p>
                  <ul className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {mine.map((p) => (
                      <li key={`${p.id}-${p.index}`} className="slot p-1 flex flex-col gap-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => setZoom({ picture: p, name: r.name })}
                          data-zoom-key={`res-${p.id}-${p.index}`}
                          className="block aspect-square rounded-md bg-white overflow-hidden cursor-zoom-in"
                          aria-label={`${r.name}さんの「${p.prompt}」を拡大`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.image} alt={p.prompt} className="w-full h-full object-contain" loading="lazy" draggable={false} />
                        </button>
                        <p className="text-xs font-bold text-center truncate">{p.prompt}</p>
                        <p className="text-[10px] text-muted text-center truncate -mt-1">
                          AI「{p.guess}」{p.ai && "（AI判定）"}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </section>

      <section className="flex flex-col items-center gap-2 pb-6">
        <button type="button" disabled={!canBack || busy} onClick={onBack} className="btn-gold text-lg px-8 py-3">
          ロビーに戻る
        </button>
        {!canBack && <p className="text-xs text-muted">観戦者はロビーに戻す操作はできません</p>}
      </section>

      {zoom && (
        <PictureZoom
          image={zoom.picture.image}
          title={`「${zoom.picture.prompt}」`}
          caption={`${zoom.name}さんの絵 ／ AI「${zoom.picture.guess}」${zoom.picture.ai ? "（AI判定）" : ""}`}
          getOrigin={() => zoomOrigin(`res-${zoom.picture.id}-${zoom.picture.index}`)}
          onClose={() => setZoom(null)}
        />
      )}
    </div>
  );
}
