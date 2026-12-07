"use client";

import { useState } from "react";
import Confetti from "@/components/Confetti";
import MyStats from "@/components/MyStats";
import OrnateTitle from "@/components/OrnateTitle";
import type { UseRoomResult } from "@/hooks/useRoom";

const MEDALS = ["🥇", "🥈", "🥉"];

/** 黒ひげWiki一発の最終結果。合計点の順位と、出題のふりかえり */
export default function WikiResultsView({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  const [busy, setBusy] = useState(false);
  if (!state) return null;
  const ranking = state.wiki.ranking ?? [];
  const history = state.wiki.history ?? [];
  const canBack = state.wiki.isPlayer || state.you.isHost;
  const me = ranking.find((r) => r.isYou);
  const top = ranking[0];

  // 自分の成績（ほかの人の分は出さない）
  const myTurns = history.filter((h) => h.status !== "cancelled" && h.guesserIsYou);
  const myGuessed = myTurns.filter((h) => h.status === "correct");

  const onBack = async () => {
    if (busy || !canBack) return;
    setBusy(true);
    await send({ type: "backToLobby" });
    setBusy(false);
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 space-y-10">
      {me?.rank === 1 && <Confetti fireKey="wiki-results" intensity={2} />}

      <section className="text-center flex flex-col items-center gap-2">
        <OrnateTitle className="mb-2">最終結果</OrnateTitle>
        {top && (
          <p className="pop-in font-display text-xl sm:text-2xl font-extrabold text-ink">
            優勝：<span className="text-gilt">{ranking.filter((r) => r.rank === 1).map((r) => r.name).join("・")}</span>さん
          </p>
        )}
        <ol className="w-full max-w-md flex flex-col gap-1.5 mt-3">
          {ranking.map((r, i) => (
            <li
              key={i}
              className={`slot ${r.isYou ? "slot-you" : ""} ${r.rank === 1 ? "gold-glow" : ""} flex items-center gap-3 px-4 py-2.5`}
            >
              <span className="w-8 shrink-0 text-center font-display font-extrabold text-lg text-gold">
                {MEDALS[r.rank - 1] ?? `${r.rank}位`}
              </span>
              <span className="font-bold truncate min-w-0 text-left flex-1">
                {r.name}
                {r.isYou && <span className="text-gold font-normal">（あなた）</span>}
              </span>
              <span className="shrink-0 font-display text-2xl font-extrabold text-gilt tabular-nums">{r.score}</span>
              <span className="text-muted text-xs">点</span>
            </li>
          ))}
        </ol>
      </section>

      {me && (
        <MyStats
          stats={[
            { label: "順位", value: me.rank, unit: `/ ${ranking.length}位` },
            { label: "合計", value: me.score, unit: "点" },
            { label: "当てた記事", value: myGuessed.length, unit: `/ ${myTurns.length}回` },
          ]}
        />
      )}

      {history.length > 0 && (
        <section>
          <OrnateTitle className="mb-3">出題された記事</OrnateTitle>
          <div className="ornate-2 overflow-hidden">
            {history.map((h, i) => (
              <div key={i} className="border-b border-line last:border-b-0 flex items-center gap-2 sm:gap-3 px-3 py-2.5 text-sm">
                <span
                  className={`w-12 shrink-0 text-center text-xs font-bold ${
                    h.status === "correct" ? "text-crimson" : h.status === "missed" ? "text-gold" : "text-muted"
                  }`}
                >
                  {h.status === "correct" ? "ドボン" : h.status === "missed" ? "逃げ切り" : "中止"}
                </span>
                <span className="min-w-0 flex-1">
                  <a href={h.url} target="_blank" rel="noopener noreferrer" className="font-bold underline decoration-line underline-offset-2 hover:text-gold-2">
                    {h.title}
                  </a>
                  <span className="block text-[11px] text-muted truncate">
                    刺される側：{h.guesserName}
                    {h.status !== "cancelled" && `／公開${h.revealedCount}個`}
                    {h.dobonName && `／ドボン：${h.dobonName}`}
                  </span>
                </span>
                {h.myPoints !== null && <span className="shrink-0 font-display font-extrabold text-gold-2 tabular-nums">+{h.myPoints}</span>}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted text-center mt-2">
            記事の文章は Wikipedia日本語版より（
            <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.ja" target="_blank" rel="noopener noreferrer" className="underline">
              CC BY-SA 4.0
            </a>
            ）
          </p>
        </section>
      )}

      <section className="flex flex-col items-center gap-2 pb-6">
        <button type="button" disabled={!canBack || busy} onClick={onBack} className="btn-gold text-lg px-8 py-3">
          ロビーに戻る
        </button>
        {!canBack && <p className="text-xs text-muted">観戦者はロビーに戻す操作はできません</p>}
      </section>
    </div>
  );
}
