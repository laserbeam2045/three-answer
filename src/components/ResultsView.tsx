"use client";

import { wikiWinnerText } from "@/lib/wiki/constants";
import { drawWinnerText } from "@/lib/draw/constants";
import { shiriResultText } from "@/lib/shiri/constants";
import { useMemo, useState } from "react";
import type { UseRoomResult } from "@/hooks/useRoom";
import type { Role } from "@/lib/types";
import { ROLES } from "@/lib/types";
import CardTile from "@/components/CardTile";
import SeatBadge from "@/components/SeatBadge";
import Confetti from "@/components/Confetti";
import OrnateTitle from "@/components/OrnateTitle";
import Collapse from "@/components/Collapse";
import MyStats from "@/components/MyStats";

const ROLE_BG: Record<Role, string> = {
  A: "bg-player-a",
  B: "bg-player-b",
  C: "bg-player-c",
};

function scoreComment(score: number): string {
  if (score >= 20) return "パーフェクト！！";
  if (score >= 16) return "お見事！";
  if (score >= 11) return "いいチームワーク！";
  if (score >= 6) return "まだまだ伸びしろあり";
  return "次はきっとできる…！";
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function CardChip({
  role,
  word,
  faded,
  note,
}: {
  role: Role;
  word: string;
  faded?: boolean;
  note?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-bold text-white ${ROLE_BG[role]} ${
        faded ? "opacity-40" : ""
      }`}
    >
      {word}
      {note && <span className="text-[10px] font-normal opacity-90">（{note}）</span>}
    </span>
  );
}

export default function ResultsView({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // この20問で正解に必要だったカード（= 使われたカード）の集合
  const usedKeys = useMemo(() => {
    const s = new Set<string>();
    for (const h of state?.history ?? []) {
      for (const r of h.question.required) s.add(`${r.role}:${r.card}`);
    }
    return s;
  }, [state?.history]);

  if (!state) return null;

  const history = state.history ?? [];
  const score = state.score ?? 0;
  const total = history.length > 0 ? history.length : 20;
  const highScore = score >= 16;
  const isSeated = state.you.role !== null;

  // 自分の成績（ほかの人の分は出さない）: 自分の札が必要だった問題で正しく出せたか、要らない問題で控えられたか
  const myRole = state.you.role;
  let needed = 0;
  let hit = 0;
  let extra = 0;
  for (const h of history) {
    const req = h.question.required.filter((r) => r.role === myRole);
    const mine = h.result.played.find((p) => p.role === myRole);
    if (req.length > 0) {
      needed++;
      if (mine && req.some((r) => r.card === mine.card)) hit++;
    } else if (mine) {
      extra++;
    }
  }
  const notNeeded = history.length - needed;

  const metaOf = (setId: string) =>
    [...state.setMeta, ...state.bomber.setMeta].find((m) => m.id === setId);

  const onBackToLobby = async () => {
    if (busy || !isSeated) return;
    setBusy(true);
    await send({ type: "backToLobby" });
    setBusy(false);
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 space-y-10">
      {highScore && <Confetti fireKey="results" intensity={score >= total ? 2.2 : 1.4} />}

      {/* 1. スコア発表 */}
      <section className="text-center flex flex-col items-center py-4">
        <div className={`rays ${highScore ? "" : "opacity-95"}`}>
          <div className={`medallion pop-in ${highScore ? "gold-glow" : ""}`}>
            <p className="font-display text-gold-3 text-[10px] sm:text-xs font-bold tracking-[0.35em] pl-[0.35em] mb-2">
              最終スコア
            </p>
            <p className="font-display text-gilt text-6xl sm:text-7xl font-extrabold leading-none">
              {score}
            </p>
            <p className="font-display text-muted text-base sm:text-lg font-bold mt-2">/ {total}</p>
          </div>
        </div>
        <p
          className="pop-in mt-8 font-display text-xl sm:text-2xl font-extrabold text-ink tracking-wider"
          style={{ animationDelay: "0.4s" }}
        >
          {scoreComment(score)}
        </p>
      </section>

      {myRole && history.length > 0 && (
        <MyStats
          stats={[
            { label: "必要な札を出せた", value: hit, unit: `/ ${needed}問` },
            { label: "出番なしで控えた", value: notNeeded - extra, unit: `/ ${notNeeded}問` },
          ]}
        />
      )}

      {/* 2. 全問履歴 */}
      {history.length > 0 && (
        <section>
          <OrnateTitle className="mb-3">全{total}問のふりかえり</OrnateTitle>
          <div className="ornate-2 overflow-hidden">
            {history.map((h, i) => {
              const open = openIdx === i;
              const requiredKeys = new Set(
                h.question.required.map((r) => `${r.role}:${r.card}`)
              );
              const playedKeys = new Set(
                h.result.played.map((p) => `${p.role}:${p.card}`)
              );
              return (
                <div key={i} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setOpenIdx(open ? null : i)}
                    className="w-full flex items-center gap-2 sm:gap-3 px-3 py-2.5 text-left hover:bg-panel-2 transition-colors cursor-pointer"
                  >
                    <span className="text-muted text-xs w-9 shrink-0">
                      Q{h.result.qIndex + 1}
                    </span>
                    <span
                      className={`w-6 shrink-0 text-center text-xl font-black ${
                        h.result.correct ? "text-gold" : "text-player-a"
                      }`}
                    >
                      {h.result.correct ? "○" : "×"}
                    </span>
                    <span className="font-bold truncate min-w-0">
                      {h.question.answerDisplay}
                    </span>
                    <span className="ml-auto flex flex-wrap justify-end gap-1 shrink-0 max-w-[40%]">
                      {h.result.played.length === 0 ? (
                        <span className="text-xs text-muted">出札なし</span>
                      ) : (
                        h.result.played.map((p) => (
                          <CardChip key={p.role} role={p.role} word={p.card} />
                        ))
                      )}
                    </span>
                    <span
                      className={`text-muted text-[10px] shrink-0 transition-transform duration-300 ease-out ${
                        open ? "rotate-180" : ""
                      }`}
                    >
                      ▼
                    </span>
                  </button>

                  <Collapse open={open}>
                    <div className="px-4 pb-5 pt-2 space-y-4 bg-panel-2/50">
                      <p className="text-sm leading-relaxed">{h.question.q}</p>

                      <div>
                        <p className="text-xs text-muted mb-1">正解</p>
                        <p className="font-bold text-gold">
                          {h.question.answerDisplay}
                          <span className="text-muted font-normal">
                            （{h.question.answerReading}）
                          </span>
                        </p>
                      </div>

                      <div>
                        <p className="text-xs text-muted mb-1.5">必要だったカード</p>
                        <div className="flex flex-wrap items-center gap-1">
                          {h.question.required.map((r, j) => {
                            const played = playedKeys.has(`${r.role}:${r.card}`);
                            return (
                              <span key={j} className="inline-flex items-center gap-1">
                                {j > 0 && (
                                  <span className="text-muted text-xs">＋</span>
                                )}
                                <CardChip
                                  role={r.role}
                                  word={r.card}
                                  faded={!played}
                                  note={played ? undefined : "出ず"}
                                />
                              </span>
                            );
                          })}
                          <span className="text-muted text-xs ml-1">
                            ＝ {h.question.answerReading}
                          </span>
                        </div>
                      </div>

                      <div>
                        <p className="text-xs text-muted mb-1.5">実際に出たカード</p>
                        {h.result.played.length === 0 ? (
                          <p className="text-sm text-muted">誰も出しませんでした</p>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {h.result.played.map((p) => (
                              <CardChip
                                key={p.role}
                                role={p.role}
                                word={p.card}
                                note={
                                  requiredKeys.has(`${p.role}:${p.card}`)
                                    ? undefined
                                    : "不要"
                                }
                              />
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <p className="text-xs text-muted mb-1">解説</p>
                        <p className="text-sm text-muted leading-relaxed">
                          {h.question.explanation}
                        </p>
                      </div>
                    </div>
                  </Collapse>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. 全員の手札公開 */}
      {state.allHands && (
        <section>
          <OrnateTitle className="mb-3">全員の手札公開</OrnateTitle>
          <div className="grid gap-4 md:grid-cols-3">
            {ROLES.map((role) => {
              const seat = state.seats.find((s) => s.role === role);
              const hand = state.allHands?.[role] ?? [];
              return (
                <div key={role} className="slot p-4">
                  <div className="mb-3">
                    {seat ? (
                      <SeatBadge seat={seat} isYou={state.you.role === role} />
                    ) : (
                      <span className="font-bold">{role}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    {hand.map((w, i) => {
                      const used = usedKeys.has(`${role}:${w}`);
                      return (
                        <div key={i} className="flex flex-col items-center gap-0.5">
                          <CardTile
                            word={w}
                            size="sm"
                            role={role}
                            className={
                              used
                                ? "outline outline-2 outline-gold"
                                : "opacity-35"
                            }
                          />
                          {!used && (
                            <span className="text-[10px] text-muted">未使用</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. これまでの記録 */}
      {state.gameRecords.length > 0 && (
        <section>
          <OrnateTitle className="mb-3">これまでの記録</OrnateTitle>
          <div className="ornate-2 overflow-hidden">
            {state.gameRecords.map((r, i) => {
              const meta = metaOf(r.setId);
              return (
                <div
                  key={i}
                  className="flex items-center gap-3 px-4 py-2.5 border-b border-line last:border-b-0"
                >
                  <span className="text-muted text-xs w-12 shrink-0">{i + 1}戦目</span>
                  <span className="font-bold truncate min-w-0">
                    {r.setId === "moji" ? "ひと文字リーグ" : r.setId === "wiki" ? "黒ひげWiki一発" : r.setId === "draw" ? "お絵描きレース" : r.setId === "shiri" ? "絵しりとり" : meta?.title ?? r.setId}
                  </span>
                  {r.mode === "wiki" || r.mode === "draw" || r.mode === "shiri" ? (
                    <span className="ml-auto shrink-0 font-bold text-gold text-sm truncate max-w-[55%]">
                      {r.mode === "shiri" ? shiriResultText(r) : r.mode === "draw" ? drawWinnerText(r) : wikiWinnerText(r)}
                    </span>
                  ) : (
                  <span className="ml-auto shrink-0 font-black text-gold">
                    {r.score}
                    {r.mode !== "three" && "点"}
                    <span className="text-muted font-normal text-xs"> / {r.total}</span>
                  </span>
                  )}
                  <span className="text-muted text-xs shrink-0 hidden sm:inline">
                    {formatDate(r.finishedAt)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. ロビーへ戻る */}
      <section className="flex flex-col items-center gap-2 pb-6">
        <button
          type="button"
          disabled={!isSeated || busy}
          onClick={onBackToLobby}
          className="btn-gold text-lg px-8 py-3"
        >
          ロビーに戻る（別のセットで遊ぶ）
        </button>
        {!isSeated && (
          <p className="text-xs text-muted">観戦者はロビーに戻す操作はできません</p>
        )}
      </section>
    </div>
  );
}
