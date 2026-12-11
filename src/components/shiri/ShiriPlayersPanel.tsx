"use client";

import OrnateTitle from "@/components/OrnateTitle";
import type { UseRoomResult } from "@/hooks/useRoom";
import { formatShiriSeconds, SHIRI_LAPS_OPTIONS, SHIRI_SECONDS_OPTIONS } from "@/lib/shiri/constants";

function Choice<T extends number>({
  label,
  options,
  value,
  format,
  isHost,
  onPick,
}: {
  label: string;
  options: readonly T[];
  value: T;
  format: (v: T) => string;
  isHost: boolean;
  onPick: (v: T) => void;
}) {
  return (
    <div>
      <p className="text-sm font-bold text-center mb-2">{label}</p>
      <div className="flex justify-center">
        <div className="inline-flex rounded-lg border border-gold-3 overflow-hidden">
          {options.map((v) => {
            const active = value === v;
            return (
              <button
                key={v}
                type="button"
                disabled={!isHost}
                onClick={isHost ? () => onPick(v) : undefined}
                className={`px-5 sm:px-7 py-2 text-sm font-bold whitespace-nowrap transition-colors ${
                  active ? "plaque rounded-none shadow-none" : `bg-panel-2 text-muted ${isHost ? "hover:text-ink cursor-pointer" : ""}`
                } ${isHost ? "" : "cursor-default"}`}
              >
                {format(v)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 絵しりとりの参加者一覧と、設定（1手の制限時間・1人が描く回数）。ロビー */
export default function ShiriPlayersPanel({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  if (!state) return null;
  const { players, isPlayer, maxPlayers, minPlayers, seconds, laps } = state.shiri;
  const full = players.length >= maxPlayers;
  const isHost = state.you.isHost;
  const turns = players.length * laps;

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
              <span className={`w-2 h-2 rounded-full shrink-0 ${p.active ? "bg-player-c" : "bg-muted/50"}`} aria-label={p.active ? "接続中" : "離席中"} />
              <span className="text-sm font-bold truncate min-w-0">
                {p.name}
                {p.isYou && <span className="text-gold font-normal">（あなた）</span>}
              </span>
              {isHost && !p.isYou && !p.active && (
                <button type="button" onClick={() => void send({ type: "shiriKick", id: p.id })} className="ml-auto shrink-0 text-xs text-muted hover:text-ink underline">
                  外す
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="flex justify-center">
        {isPlayer ? (
          <button type="button" onClick={() => void send({ type: "shiriLeave" })} className="btn-ghost px-5 py-1.5 text-sm">
            参加をやめる
          </button>
        ) : (
          <button type="button" disabled={full} onClick={() => void send({ type: "shiriJoin" })} className="btn-gold px-8 py-2.5 text-base tracking-widest">
            {full ? "満員です" : "参加する"}
          </button>
        )}
      </div>
      <p className="text-xs text-muted text-center mt-2">
        {minPlayers}人から遊べます。描く順番は始めるときにばらばらに決まります。
        {players.length >= minPlayers && (
          <>
            <br />
            全部で{turns}枚（いまの人数で約{Math.ceil((turns * seconds) / 60)}分まで）
          </>
        )}
      </p>

      <div className="mt-4 pt-4 border-t border-line flex flex-col gap-4">
        {!isHost && <p className="text-xs text-muted text-center -mb-2">設定はルーム作成者が選びます</p>}
        <Choice
          label="1枚の制限時間"
          options={SHIRI_SECONDS_OPTIONS}
          value={seconds as (typeof SHIRI_SECONDS_OPTIONS)[number]}
          format={formatShiriSeconds}
          isHost={isHost}
          onPick={(v) => void send({ type: "setShiriSeconds", seconds: v })}
        />
        <Choice
          label="1人が描く回数"
          options={SHIRI_LAPS_OPTIONS}
          value={laps as (typeof SHIRI_LAPS_OPTIONS)[number]}
          format={(v) => `${v}回`}
          isHost={isHost}
          onPick={(v) => void send({ type: "setShiriLaps", laps: v })}
        />
      </div>
    </section>
  );
}
