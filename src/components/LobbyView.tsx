"use client";

import { useEffect, useRef, useState } from "react";
import { getLocalName, setLocalName, type UseRoomResult } from "@/hooks/useRoom";
import SeatBadge from "@/components/SeatBadge";
import OrnateTitle from "@/components/OrnateTitle";
import RulesContent from "@/components/RulesContent";
import BomberPlayersPanel from "@/components/bomber/BomberPlayersPanel";
import BomberRulesContent from "@/components/bomber/BomberRulesContent";
import MojiPlayersPanel from "@/components/moji/MojiPlayersPanel";
import MojiRulesContent from "@/components/moji/MojiRulesContent";
import MojiRatePanel, { mojiAvailable } from "@/components/moji/MojiRatePanel";
import WikiPlayersPanel from "@/components/wiki/WikiPlayersPanel";
import WikiRulesContent from "@/components/wiki/WikiRulesContent";
import DrawPlayersPanel from "@/components/draw/DrawPlayersPanel";
import DrawRulesContent from "@/components/draw/DrawRulesContent";
import { DRAW_MAX_PLAYERS, drawWinnerText } from "@/lib/draw/constants";
import ShiriPlayersPanel from "@/components/shiri/ShiriPlayersPanel";
import ShiriRulesContent from "@/components/shiri/ShiriRulesContent";
import { SHIRI_MAX_PLAYERS, SHIRI_MIN_PLAYERS, shiriResultText } from "@/lib/shiri/constants";
import { WIKI_MAX_PLAYERS, WIKI_MIN_PLAYERS, wikiWinnerText } from "@/lib/wiki/constants";
import { MOJI_DEFAULT_RATE_MAX, MOJI_DEFAULT_RATE_MIN, MOJI_DEFAULT_SECONDS, MOJI_MAX_PLAYERS, MOJI_MIN_PLAYERS, MOJI_SECONDS_OPTIONS } from "@/lib/moji/engine";
import { BOMBER_MAX_PLAYERS, BOMBER_SECONDS_PER_ANSWER_OPTIONS, BOMBER_SLOTS } from "@/lib/bomber/match";
import type { GameMode, Role } from "@/lib/types";

const SEAT_STYLES: Record<Role, { color: string; text: string; btn: string }> = {
  A: { color: "#ec4899", text: "text-player-a", btn: "bg-player-a hover:brightness-110" },
  B: { color: "#3b82f6", text: "text-player-b", btn: "bg-player-b hover:brightness-110" },
  C: { color: "#22c55e", text: "text-player-c", btn: "bg-player-c hover:brightness-110" },
};

const SECONDS_OPTIONS = [30, 45, 60, 90];

const MODES: { mode: GameMode; title: string; desc: string }[] = [
  { mode: "three", title: "Three Answer", desc: "3人でカードを合体させて答える協力クイズ" },
  { mode: "bomber", title: "ファイブボンバー", desc: `1〜${BOMBER_MAX_PLAYERS}人で答えを5つつなぐリレークイズ` },
  { mode: "moji", title: "ひと文字リーグ", desc: `${MOJI_MIN_PLAYERS}〜${MOJI_MAX_PLAYERS}人で1文字ずつ答えをつくる協力クイズ` },
  { mode: "wiki", title: "黒ひげWiki一発", desc: `${WIKI_MIN_PLAYERS}〜${WIKI_MAX_PLAYERS}人で、黒塗りの記事のリンクを1つずつ開けていく` },
  { mode: "draw", title: "お絵描きレース", desc: `1〜${DRAW_MAX_PLAYERS}人で、AI に当ててもらえる絵を時間内に何枚描けるか競う` },
  { mode: "shiri", title: "絵しりとり", desc: `${SHIRI_MIN_PLAYERS}〜${SHIRI_MAX_PLAYERS}人で、前の人の絵だけを見てしりとりをつなぐ` },
];

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <OrnateTitle className="mb-3">{children}</OrnateTitle>;
}

/** ルーム作成者以外に表示する補足 */
function HostOnlyNote({ show }: { show: boolean }) {
  if (!show) return null;
  return <p className="text-xs text-muted text-center -mt-2 mb-3">ルーム作成者が選びます</p>;
}

export default function LobbyView({ room }: { room: UseRoomResult }) {
  const { state, send } = room;

  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  // 前回入力した名前(localStorage)を最優先。自動割当の「観戦者N」は空欄として扱う
  const [nameInput, setNameInput] = useState(() => {
    const local = getLocalName();
    if (local) return local;
    const server = room.state?.you.name ?? "";
    return server.startsWith("観戦者") ? "" : server;
  });
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (!state) return null;

  const roomUrl = origin ? `${origin}/room/${state.roomId}` : "";

  const copyUrl = async () => {
    if (!roomUrl) return;
    try {
      await navigator.clipboard.writeText(roomUrl);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // クリップボード非対応環境では何もしない（URLは選択コピー可能）
    }
  };

  const submitName = () => {
    const n = nameInput.trim();
    if (!n || n === state.you.name) return;
    setLocalName(n);
    void send({ type: "setName", name: n });
  };

  const isBomber = state.mode === "bomber";
  const isMoji = state.mode === "moji";
  const isWiki = state.mode === "wiki";
  const isDraw = state.mode === "draw";
  const isShiri = state.mode === "shiri";

  // ---- 開始条件 ----
  const startReasons: string[] = [];
  if (isShiri) {
    if (state.shiri.players.length < SHIRI_MIN_PLAYERS) startReasons.push(`参加者が${SHIRI_MIN_PLAYERS}人以上必要です`);
    const inactive = state.shiri.players.filter((p) => !p.active);
    if (inactive.length > 0) {
      startReasons.push(`${inactive.map((p) => p.name).join("・")}さんが席を離れています`);
    }
  } else if (isDraw) {
    if (state.draw.players.length === 0) startReasons.push("参加者がいません");
    const inactive = state.draw.players.filter((p) => !p.active);
    if (inactive.length > 0) {
      startReasons.push(`${inactive.map((p) => p.name).join("・")}さんが席を離れています`);
    }
  } else if (isWiki) {
    if (state.wiki.players.length < WIKI_MIN_PLAYERS) startReasons.push(`参加者が${WIKI_MIN_PLAYERS}人以上必要です`);
    const inactive = state.wiki.players.filter((p) => !p.active);
    if (inactive.length > 0) {
      startReasons.push(`${inactive.map((p) => p.name).join("・")}さんが席を離れています`);
    }
  } else if (isMoji) {
    if (state.moji.players.length < MOJI_MIN_PLAYERS) startReasons.push(`参加者が${MOJI_MIN_PLAYERS}人以上必要です`);
    else if (
      mojiAvailable(
        state.moji.players.length,
        state.settings.mojiRateMin ?? MOJI_DEFAULT_RATE_MIN,
        state.settings.mojiRateMax ?? MOJI_DEFAULT_RATE_MAX
      ) === 0
    )
      startReasons.push("この正答率の範囲には、いまの人数で遊べる問題がありません");
    const inactive = state.moji.players.filter((p) => !p.active);
    if (inactive.length > 0) {
      startReasons.push(`${inactive.map((p) => p.name).join("・")}さんが席を離れています`);
    }
  } else if (isBomber) {
    if (state.bomber.players.length === 0) startReasons.push("参加者がいません");
    const inactive = state.bomber.players.filter((p) => !p.active);
    if (inactive.length > 0) {
      startReasons.push(`${inactive.map((p) => p.name).join("・")}さんが席を離れています`);
    }
  } else {
    if (state.seats.some((s) => !s.id)) {
      startReasons.push("3つの席がすべて埋まっていません");
    }
    const inactiveSeats = state.seats.filter((s) => s.id && !s.active);
    if (inactiveSeats.length > 0) {
      startReasons.push(
        `${inactiveSeats.map((s) => s.name ?? `${s.role}席`).join("・")}さんが席を離れています`
      );
    }
  }
  if (!isMoji && !isWiki && !isDraw && !isShiri && !state.setId) {
    startReasons.push("問題セットを選択してください");
  }
  const canStart = startReasons.length === 0;

  const titleOf = (setId: string) =>
    setId === "moji" ? "ひと文字リーグ" : setId === "wiki" ? "黒ひげWiki一発" : setId === "draw" ? "お絵描きレース" : setId === "shiri" ? "絵しりとり" : [...state.setMeta, ...state.bomber.setMeta].find((m) => m.id === setId)?.title ?? setId;
  const setMeta = isBomber ? state.bomber.setMeta : state.setMeta;
  const secondsOptions = isMoji ? MOJI_SECONDS_OPTIONS : isBomber ? BOMBER_SECONDS_PER_ANSWER_OPTIONS : SECONDS_OPTIONS;
  const currentSeconds = isMoji
    ? state.settings.mojiSeconds ?? MOJI_DEFAULT_SECONDS
    : isBomber
      ? state.settings.bomberSecondsPerAnswer
      : state.settings.answerSeconds;

  let youChipMarked = false;

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col gap-3 sm:gap-6 p-3 sm:p-6 pb-16">
      {/* 1. 招待パネル */}
      <section className="ornate-2 p-3 sm:p-5">
        <SectionTitle>友達を招待</SectionTitle>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            readOnly
            value={roomUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="field flex-1 min-w-0 px-3 py-2 text-sm font-mono"
            aria-label="ルームURL"
          />
          <button
            type="button"
            onClick={() => void copyUrl()}
            className={copied ? "btn-ghost on shrink-0 px-4 py-2 text-sm" : "btn-gold shrink-0 px-4 py-2 text-sm"}
          >
            {copied ? "コピーしました！" : "URLをコピー"}
          </button>
        </div>
        <p className="text-muted text-sm mt-2">
          URLを共有すれば開くだけで参加できます
        </p>
      </section>

      {/* 2. 名前編集 */}
      <section className="ornate-2 p-3 sm:p-5">
        <SectionTitle>あなたの名前</SectionTitle>
        <div className="flex gap-2">
          <input
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitName();
            }}
            maxLength={16}
            placeholder="名前を入力"
            className="field flex-1 min-w-0 px-3 py-2"
            aria-label="あなたの名前"
          />
          <button
            type="button"
            onClick={submitName}
            disabled={!nameInput.trim() || nameInput.trim() === state.you.name}
            className="btn-ghost shrink-0 px-4 py-2 text-sm"
          >
            変更
          </button>
        </div>
      </section>

      {/* ゲームの種類（ルーム作成者のみ操作可） */}
      <section className="ornate-2 p-3 sm:p-5">
        <SectionTitle>ゲームの種類</SectionTitle>
        <HostOnlyNote show={!state.you.isHost} />
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
          {MODES.map((m) => {
            const selected = state.mode === m.mode;
            return (
              <button
                key={m.mode}
                type="button"
                disabled={!state.you.isHost}
                onClick={state.you.isHost ? () => void send({ type: "setMode", mode: m.mode }) : undefined}
                className={`slot text-center p-3 sm:p-4 transition-colors ${
                  selected ? "slot-you gold-glow" : state.you.isHost ? "opacity-70" : "opacity-50"
                } ${state.you.isHost ? "hover:border-gold-3 cursor-pointer" : "cursor-default"}`}
              >
                <span
                  className={`block font-display text-base sm:text-xl font-extrabold tracking-wider ${
                    selected ? "text-gilt" : "text-ink"
                  }`}
                >
                  {m.title}
                </span>
                <span className="block mt-1 text-[11px] sm:text-xs text-muted leading-snug">{m.desc}</span>
              </button>
            );
          })}
        </div>
      </section>

      {isBomber && <BomberPlayersPanel room={room} />}
      {isMoji && <MojiPlayersPanel room={room} />}
      {isMoji && <MojiRatePanel room={room} />}
      {isWiki && <WikiPlayersPanel room={room} />}
      {isDraw && <DrawPlayersPanel room={room} />}
      {isShiri && <ShiriPlayersPanel room={room} />}

      {/* 3. 席パネル */}
      {state.mode === "three" && (
      <section className="ornate-2 p-3 sm:p-5">
        <SectionTitle>プレイヤー席</SectionTitle>
        <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
          {state.seats.map((seat) => {
            const style = SEAT_STYLES[seat.role];
            const isYou = seat.role === state.you.role;
            const isEmpty = !seat.id;
            const isOtherInactive = !isEmpty && !isYou && !seat.active;
            return (
              <div
                key={seat.role}
                className={`seat-card p-1.5 pt-3 sm:p-4 sm:pt-5 min-h-28 sm:min-h-36 flex flex-col items-center justify-between gap-1.5 sm:gap-3 min-w-0 ${
                  isEmpty ? "seat-empty" : ""
                } ${isYou ? "seat-you" : ""}`}
                style={{ "--seat-color": style.color } as React.CSSProperties}
              >
                <div className={`font-display text-2xl sm:text-3xl font-extrabold ${style.text}`}>
                  {seat.role}
                </div>
                {isEmpty ? (
                  <>
                    <p className="text-muted text-xs sm:text-sm">空席</p>
                    <button
                      type="button"
                      onClick={() => void send({ type: "sit", role: seat.role })}
                      className={`w-full py-1.5 sm:py-2 rounded-lg font-bold text-white text-xs sm:text-sm ${style.btn} transition`}
                    >
                      <span className="sm:hidden">座る</span>
                      <span className="hidden sm:inline">この席に座る</span>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="min-w-0 max-w-full">
                      <SeatBadge seat={seat} isYou={isYou} />
                    </div>
                    {isYou ? (
                      <button
                        type="button"
                        onClick={() => void send({ type: "standUp" })}
                        className="btn-ghost w-full py-1.5 sm:py-2 text-xs sm:text-sm"
                      >
                        席を立つ
                      </button>
                    ) : isOtherInactive ? (
                      <button
                        type="button"
                        onClick={() => void send({ type: "sit", role: seat.role })}
                        className={`w-full py-1.5 sm:py-2 rounded-lg font-bold text-white text-xs sm:text-sm ${style.btn} transition`}
                      >
                        <span className="sm:hidden">交代する</span>
                        <span className="hidden sm:inline">代わりに座る</span>
                      </button>
                    ) : (
                      <div className="h-7 sm:h-9" aria-hidden />
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* 4. 観戦者 */}
      <section className="ornate-2 p-3 sm:p-5">
        <SectionTitle>観戦者</SectionTitle>
        {state.spectators.length === 0 ? (
          <p className="text-muted text-sm">観戦者はいません</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {state.spectators.map((sp, i) => {
              const youAreSpectator = isShiri ? !state.shiri.isPlayer : isDraw ? !state.draw.isPlayer : isWiki ? !state.wiki.isPlayer : isMoji ? !state.moji.isPlayer : isBomber ? !state.bomber.isPlayer : state.you.role === null;
              const markYou = youAreSpectator && !youChipMarked && sp.name === state.you.name;
              if (markYou) youChipMarked = true;
              return (
                <span
                  key={`${sp.name}-${i}`}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm border ${
                    markYou
                      ? "border-gold text-gold bg-gold/10"
                      : "border-line bg-panel-2 text-ink"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      sp.active ? "bg-player-c" : "bg-muted"
                    }`}
                    aria-hidden
                  />
                  {sp.name}
                  {markYou && "（あなた）"}
                </span>
              );
            })}
          </div>
        )}
      </section>

      {/* 5. 問題セット選択（ルーム作成者のみ操作可）。ひと文字リーグは人数に合わせて自動で選ぶのでセットは無い */}
      {!isMoji && !isWiki && !isDraw && !isShiri && (
      <section className="ornate-2 p-3 sm:p-5">
        <SectionTitle>問題セット</SectionTitle>
        <HostOnlyNote show={!state.you.isHost} />
        <p className="text-xs text-muted mb-3 -mt-1 text-center">
          どのセットも全{isBomber ? 10 : 20}問です。好きなものを選んでください。
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {setMeta.map((m) => {
            const selected = state.setId === m.id;
            return (
              <button
                key={m.id}
                type="button"
                disabled={!state.you.isHost}
                onClick={
                  state.you.isHost
                    ? () => void send({ type: "selectSet", setId: m.id })
                    : undefined
                }
                className={`slot text-left p-4 transition-colors ${
                  selected ? "slot-you gold-glow" : ""
                } ${state.you.isHost ? "hover:border-gold-3 cursor-pointer" : "cursor-default opacity-80"} ${
                  selected ? "opacity-100" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`font-display text-lg font-extrabold tracking-widest ${
                      selected ? "text-gilt" : "text-ink"
                    }`}
                  >
                    {m.title}
                  </span>
                  {m.played && (
                    <span className="shrink-0 text-xs px-2 py-0.5 rounded-full border border-line text-muted bg-panel">
                      プレイ済み
                    </span>
                  )}
                </div>
                <p className="mt-2 text-sm text-muted leading-relaxed line-clamp-2 sm:line-clamp-none">
                  {m.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>
      )}

      {/* 6. 制限時間設定（ルーム作成者のみ操作可）。黒ひげWiki一発は持ち時間が決まっている */}
      {!isWiki && !isDraw && !isShiri && (
      <section className="ornate-2 p-3 sm:p-5">
        <SectionTitle>{isBomber ? "制限時間（答え1つあたり）" : "解答時間（1問あたり）"}</SectionTitle>
        <HostOnlyNote show={!state.you.isHost} />
        <div className="flex justify-center">
        <div className="inline-flex rounded-lg border border-gold-3 overflow-hidden">
          {secondsOptions.map((sec) => {
            const active = currentSeconds === sec;
            return (
              <button
                key={sec}
                type="button"
                disabled={!state.you.isHost}
                onClick={
                  state.you.isHost
                    ? () =>
                        void send(
                          isMoji
                            ? { type: "setMojiSeconds", seconds: sec }
                            : isBomber
                              ? { type: "setBomberSeconds", seconds: sec }
                              : { type: "setAnswerSeconds", seconds: sec }
                        )
                    : undefined
                }
                className={`px-2.5 sm:px-6 py-2 text-sm font-bold whitespace-nowrap transition-colors ${
                  active
                    ? "plaque rounded-none shadow-none"
                    : `bg-panel-2 text-muted ${state.you.isHost ? "hover:text-ink cursor-pointer" : ""}`
                } ${state.you.isHost ? "" : "cursor-default"}`}
              >
                {sec}秒
              </button>
            );
          })}
        </div>
        </div>
        {isBomber && (
          <p className="text-xs text-muted text-center mt-2">
            5つ答える問題は{currentSeconds * BOMBER_SLOTS}秒、10個答える問題は
            {currentSeconds * BOMBER_SLOTS * 2}秒（答える数に比例）になります
          </p>
        )}
      </section>
      )}

      {/* 7. 開始ボタン（ルーム作成者のみ） */}
      <section>
        {state.you.isHost ? (
          <button
            type="button"
            disabled={!canStart}
            onClick={() => void send({ type: "start" })}
            className={`btn-gold w-full py-3.5 sm:py-4 text-xl sm:text-2xl tracking-[0.3em] pl-[0.3em] ${
              canStart ? "gold-glow" : ""
            }`}
          >
            ゲーム開始
          </button>
        ) : (
          <div className="ornate-2 w-full py-3 sm:py-4 text-center text-muted text-sm">
            ゲーム開始はルーム作成者
            {state.hostName ? `（${state.hostName}さん）` : ""}が行います
          </div>
        )}
        {!canStart && (
          <ul className="mt-2 flex flex-col gap-1">
            {startReasons.map((r) => (
              <li key={r} className="text-xs sm:text-sm text-muted text-center">
                ・{r}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 8. これまでの記録 */}
      {state.gameRecords.length > 0 && (
        <section className="ornate-2 p-3 sm:p-5">
          <SectionTitle>これまでの記録</SectionTitle>
          <ul className="flex flex-col gap-1.5">
            {state.gameRecords.map((rec, i) => (
              <li
                key={`${rec.setId}-${rec.finishedAt}-${i}`}
                className="slot flex items-center justify-between gap-2 text-sm px-3 py-2"
              >
                <span className="text-ink truncate">{titleOf(rec.setId)}</span>
                {rec.mode === "wiki" || rec.mode === "draw" || rec.mode === "shiri" ? (
                  <span className="shrink-0 font-bold text-gold truncate max-w-[60%]">
                    {rec.mode === "shiri" ? shiriResultText(rec) : rec.mode === "draw" ? drawWinnerText(rec) : wikiWinnerText(rec)}
                  </span>
                ) : (
                <span className="shrink-0 font-bold text-gold">
                  {rec.score}
                  {rec.mode !== "three" && "点"}{" "}
                  <span className="text-muted font-normal">/ {rec.total}</span>
                </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 9. ルール説明 */}
      <section className="ornate-2 overflow-hidden">
        <details>
          <summary className="cursor-pointer select-none p-3 sm:p-4 font-display text-sm font-bold tracking-widest text-gold hover:text-gold-2 transition-colors text-center">
            はじめての方へ ── ルールを見る
          </summary>
          <div className="px-4 sm:px-5 pb-5">
            {isShiri ? <ShiriRulesContent /> : isDraw ? <DrawRulesContent /> : isWiki ? <WikiRulesContent /> : isMoji ? <MojiRulesContent /> : isBomber ? <BomberRulesContent /> : <RulesContent />}
          </div>
        </details>
      </section>
    </div>
  );
}
