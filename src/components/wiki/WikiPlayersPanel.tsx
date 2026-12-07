"use client";

import OrnateTitle from "@/components/OrnateTitle";
import type { UseRoomResult } from "@/hooks/useRoom";
import { WIKI_ROUNDS_OPTIONS } from "@/lib/wiki/constants";

/**
 * 黒ひげWiki一発の参加者一覧と、1人が刺される側になる回数の設定（ロビー）。
 * ゲームの途中からも参加できる（WikiScoreboard の「途中参加する」）
 */
export default function WikiPlayersPanel({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  if (!state) return null;
  const { players, isPlayer, minPlayers, maxPlayers, rounds } = state.wiki;
  const full = players.length >= maxPlayers;
  const isHost = state.you.isHost;

  return (
    <section className="ornate-2 p-3 sm:p-5">
      <OrnateTitle className="mb-3">
        参加者（{players.length} / {maxPlayers}人）
      </OrnateTitle>
      {players.length === 0 ? (
        <p className="text-muted text-sm text-center mb-3">まだ誰も参加していません</p>
      ) : (
        <ol className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 sm:gap-2 mb-3">
          {players.map((p, i) => (
            <li key={p.id} className={`slot ${p.isYou ? "slot-you" : ""} flex items-center gap-1.5 px-2 py-2 min-w-0`}>
              <span className="font-display text-gold text-xs font-extrabold shrink-0 tabular-nums">{i + 1}</span>
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${p.active ? "bg-player-c" : "bg-muted/50"}`}
                aria-label={p.active ? "接続中" : "離席中"}
              />
              <span className="text-sm font-bold truncate min-w-0">
                {p.name}
                {p.isYou && <span className="text-gold font-normal">（あなた）</span>}
              </span>
              {isHost && !p.isYou && !p.active && (
                <button
                  type="button"
                  onClick={() => void send({ type: "wikiKick", id: p.id })}
                  className="ml-auto shrink-0 text-xs text-muted hover:text-ink underline"
                >
                  外す
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="flex justify-center">
        {isPlayer ? (
          <button type="button" onClick={() => void send({ type: "wikiLeave" })} className="btn-ghost px-5 py-1.5 text-sm">
            参加をやめる
          </button>
        ) : (
          <button
            type="button"
            disabled={full}
            onClick={() => void send({ type: "wikiJoin" })}
            className="btn-gold px-8 py-2.5 text-base tracking-widest"
          >
            {full ? "満員です" : "参加する"}
          </button>
        )}
      </div>
      <p className="text-xs text-muted text-center mt-2">
        {minPlayers}〜{maxPlayers}人で遊べます。参加した順に「刺される側（記事を当てる人）」になります。
      </p>

      <div className="mt-4 pt-4 border-t border-line">
        <p className="text-sm font-bold text-center mb-2">1人が刺される側になる回数</p>
        {!isHost && <p className="text-xs text-muted text-center -mt-1 mb-2">ルーム作成者が選びます</p>}
        <div className="flex justify-center">
          <div className="inline-flex rounded-lg border border-gold-3 overflow-hidden">
            {WIKI_ROUNDS_OPTIONS.map((n) => {
              const active = rounds === n;
              return (
                <button
                  key={n}
                  type="button"
                  disabled={!isHost}
                  onClick={isHost ? () => void send({ type: "setWikiRounds", rounds: n }) : undefined}
                  className={`px-5 sm:px-7 py-2 text-sm font-bold whitespace-nowrap transition-colors ${
                    active ? "plaque rounded-none shadow-none" : `bg-panel-2 text-muted ${isHost ? "hover:text-ink cursor-pointer" : ""}`
                  } ${isHost ? "" : "cursor-default"}`}
                >
                  {n}回
                </button>
              );
            })}
          </div>
        </div>
        {players.length >= minPlayers && (
          <p className="text-xs text-muted text-center mt-2">
            いまの人数だと全{players.length * rounds}回の出題です
          </p>
        )}
      </div>
    </section>
  );
}

/** ゲーム中に出す、参加者ごとの合計点（得点の高い順） */
export function WikiScoreboard({ room, guesserId }: { room: UseRoomResult; guesserId?: string }) {
  const { state, send } = room;
  if (!state) return null;
  const players = [...state.wiki.players].sort((a, b) => b.score - a.score);
  return (
    <section className="w-full flex flex-col items-center gap-2">
      <ul className="flex flex-wrap justify-center gap-1.5">
        {players.map((p) => (
          <li
            key={p.id}
            className={`slot ${p.isYou ? "slot-you" : ""} flex items-center gap-1.5 px-2.5 py-1 text-xs sm:text-sm`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${p.active ? "bg-player-c" : "bg-muted/50"}`} aria-hidden />
            <span className="font-bold truncate max-w-[8em]">{p.name}</span>
            {p.id === guesserId && <span className="text-crimson text-[10px] font-bold">刺される側</span>}
            <span className="font-display font-extrabold text-gold-2 tabular-nums">{p.score}</span>
            <span className="text-muted text-[10px]">点</span>
          </li>
        ))}
      </ul>
      {state.wiki.isPlayer ? (
        <button type="button" onClick={() => void send({ type: "wikiLeave" })} className="text-xs text-muted hover:text-ink underline">
          ゲームから抜ける
        </button>
      ) : (
        <button
          type="button"
          disabled={state.wiki.players.length >= state.wiki.maxPlayers}
          onClick={() => void send({ type: "wikiJoin" })}
          className="btn-gold px-5 py-1.5 text-sm"
        >
          {state.wiki.players.length >= state.wiki.maxPlayers ? "満員です" : "途中参加する"}
        </button>
      )}
    </section>
  );
}
