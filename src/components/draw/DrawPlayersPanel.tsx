"use client";

import OrnateTitle from "@/components/OrnateTitle";
import type { UseRoomResult } from "@/hooks/useRoom";
import { DRAW_SECONDS_OPTIONS, formatDrawSeconds } from "@/lib/draw/constants";

/** お絵描きレースの参加者一覧と、制限時間の設定（ロビー） */
export default function DrawPlayersPanel({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  if (!state) return null;
  const { players, isPlayer, maxPlayers, seconds } = state.draw;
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
                  onClick={() => void send({ type: "drawKick", id: p.id })}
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
          <button type="button" onClick={() => void send({ type: "drawLeave" })} className="btn-ghost px-5 py-1.5 text-sm">
            参加をやめる
          </button>
        ) : (
          <button
            type="button"
            disabled={full}
            onClick={() => void send({ type: "drawJoin" })}
            className="btn-gold px-8 py-2.5 text-base tracking-widest"
          >
            {full ? "満員です" : "参加する"}
          </button>
        )}
      </div>
      <p className="text-xs text-muted text-center mt-2">1人でも遊べます。全員に同じお題が同じ順番で出ます。</p>

      <div className="mt-4 pt-4 border-t border-line">
        <p className="text-sm font-bold text-center mb-2">制限時間</p>
        {!isHost && <p className="text-xs text-muted text-center -mt-1 mb-2">ルーム作成者が選びます</p>}
        <div className="flex justify-center">
          <div className="inline-flex rounded-lg border border-gold-3 overflow-hidden">
            {DRAW_SECONDS_OPTIONS.map((s) => {
              const active = seconds === s;
              return (
                <button
                  key={s}
                  type="button"
                  disabled={!isHost}
                  onClick={isHost ? () => void send({ type: "setDrawSeconds", seconds: s }) : undefined}
                  className={`px-5 sm:px-7 py-2 text-sm font-bold whitespace-nowrap transition-colors ${
                    active ? "plaque rounded-none shadow-none" : `bg-panel-2 text-muted ${isHost ? "hover:text-ink cursor-pointer" : ""}`
                  } ${isHost ? "" : "cursor-default"}`}
                >
                  {formatDrawSeconds(s)}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
