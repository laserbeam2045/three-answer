"use client";

import { useEffect, useRef, useState } from "react";
import TimerBar from "@/components/TimerBar";
import WikiArticleText from "@/components/wiki/WikiArticleText";
import { WikiScoreboard } from "@/components/wiki/WikiPlayersPanel";
import { WIKI_MISS_PENALTY, wikiGuesserPoints } from "@/lib/wiki/constants";
import type { UseRoomResult } from "@/hooks/useRoom";

/** 画面の真ん中に少しだけ出す知らせ: 自分の番（公開する・答える）と、はずれの減点 */
type PopBody = { kind: "reveal" | "guess" } | { kind: "miss"; word: string; who: string | null };
type Pop = PopBody & { id: number };
const POP_MS = 1500;

/**
 * 黒ひげWiki一発の出題画面。
 * - 刺す側: 全文が見える。自分の番になったら、まだ公開されていないリンクを選んで「公開する」
 * - 刺される側: 公開されたリンクだけが見える。公開ごとに1回、記事名を答えるかパスする
 * - 観戦者: 刺される側と同じ黒塗りの画面
 */
export default function WikiQuestionView({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  const round = state?.wiki.round ?? null;
  const [picked, setPicked] = useState<number | null>(null);
  const [guess, setGuess] = useState("");
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const revealedCount = round?.revealedCount ?? 0;
  const step = round?.step;
  const canGuess = !!round && round.isGuesser && round.step === "guess";
  const canReveal = !!round && round.seeAll && round.isYourTurn && round.step === "reveal";
  const myTurn = canGuess || canReveal;
  const qIndex = state?.qIndex;
  const wrongs = round ? round.guesses.filter((g) => !g.correct && !g.pass) : [];
  const missCount = wrongs.length;

  // 画面の真ん中に少しだけ出す知らせ。重なったら順に出す
  const [pops, setPops] = useState<Pop[]>([]);
  const pushPop = (p: PopBody) => setPops((q) => [...q, { ...p, id: Date.now() + Math.random() }]);
  const pop = pops[0] ?? null;
  useEffect(() => {
    if (!pop) return;
    const t = setTimeout(() => setPops((q) => q.slice(1)), POP_MS);
    return () => clearTimeout(t);
  }, [pop]);

  // はずれた（減点された）ときは、全員に知らせる
  const missRef = useRef({ q: qIndex, n: missCount });
  const lastWrong = wrongs.at(-1)?.text ?? "";
  const guesserName = round?.guesserName ?? "";
  const isGuesser = !!round?.isGuesser;
  useEffect(() => {
    const prev = missRef.current;
    missRef.current = { q: qIndex, n: missCount };
    if (prev.q !== qIndex || missCount <= prev.n) return;
    pushPop({ kind: "miss", word: lastWrong, who: isGuesser ? null : guesserName });
    if (isGuesser) navigator.vibrate?.([90, 60, 90]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missCount, qIndex]);

  // 自分の番が回ってきたら知らせる（画面の真ん中に出す・振動・タブの名前）
  useEffect(() => {
    if (!myTurn) return;
    pushPop({ kind: canReveal ? "reveal" : "guess" });
    navigator.vibrate?.(120);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myTurn, qIndex, revealedCount, step]);
  useEffect(() => {
    if (!myTurn) return;
    const prev = document.title;
    document.title = `▶あなたの番｜${prev}`;
    return () => {
      document.title = prev;
    };
  }, [myTurn]);

  // 公開・解答が進んだら、選んでいたリンクと入力を消す
  useEffect(() => {
    setPicked(null);
  }, [revealedCount, step, state?.qIndex]);
  useEffect(() => {
    setGuess("");
  }, [state?.qIndex]);
  useEffect(() => {
    if (canGuess) inputRef.current?.focus({ preventScroll: true });
  }, [canGuess, revealedCount]);

  if (!state || !round) return null;

  const pickedToken = picked === null ? null : round.tokens.find((t) => t.k === "l" && t.i === picked);
  const lastToken = round.lastLink === null ? null : round.tokens.find((t) => t.k === "l" && t.i === round.lastLink);
  const difficulty = { expected: round.expected, baseline: round.baseline };
  const nextPoints = wikiGuesserPoints(round.revealedCount, missCount, difficulty);
  // 記録から難しさが分かっている記事だけ、見込みを出す（記録が無いうちは補正なし）
  const rated = round.expected !== round.baseline;

  const doReveal = async () => {
    if (picked === null || sending) return;
    setSending(true);
    await send({ type: "wikiReveal", link: picked });
    setSending(false);
  };
  const doGuess = async () => {
    const t = guess.trim();
    if (!t || sending) return;
    setSending(true);
    const ok = await send({ type: "wikiGuess", text: t });
    if (ok) setGuess("");
    setSending(false);
  };
  const doPass = async () => {
    if (sending) return;
    setSending(true);
    await send({ type: "wikiPass" });
    setSending(false);
  };

  // 今の状況の説明
  let status: React.ReactNode;
  if (round.step === "reveal") {
    status = canReveal ? (
      <>
        <span className="text-gold-2 font-extrabold">あなたの番です。</span>公開するリンクを選んでください
      </>
    ) : (
      <>
        <span className="font-bold text-ink">{round.actorName}</span>さんが公開するリンクを選んでいます…
      </>
    );
  } else {
    status = canGuess ? (
      <>
        <span className="text-gold-2 font-extrabold">あなたの番です。記事名を答えてください。</span>今当てれば{nextPoints}点
        <span className="text-muted">（はずれると−{WIKI_MISS_PENALTY}点）</span>
      </>
    ) : (
      <>
        <span className="font-bold text-ink">{round.guesserName}</span>さんが答えを考えています…（今当てれば{nextPoints}点）
      </>
    );
  }

  const misses = round.guesses.filter((g) => !g.correct);
  const penalty = missCount * WIKI_MISS_PENALTY;

  return (
    <div className="flex-1 w-full max-w-3xl mx-auto flex flex-col gap-2 sm:gap-4 px-3 py-2 sm:p-6 pb-28">
      {/* 役割 */}
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center">
        <span className="text-sm sm:text-base">
          刺される側：<span className="font-display font-extrabold text-crimson">{round.guesserName}</span>
          {round.isGuesser && <span className="text-gold">（あなた）</span>}
        </span>
        <span className="text-xs sm:text-sm px-2 py-0.5 rounded-full border border-line bg-panel-2 text-muted">
          {round.isGuesser ? "公開されたリンクから記事を当てよう" : round.seeAll ? "あなたは刺す側（全文が見えています）" : "観戦中"}
        </span>
      </div>

      <TimerBar room={room} />

      <div className={`flex items-center justify-between gap-2 text-xs sm:text-sm ${myTurn ? "wiki-yourturn" : ""}`}>
        <p className="min-w-0 leading-snug">{status}</p>
        <p className="shrink-0 font-display font-extrabold text-gold tabular-nums">
          公開 {round.revealedCount}
          <span className="text-muted font-normal font-sans text-xs"> / 最大{round.revealedCount + round.remaining}</span>
        </p>
      </div>

      {/* 記事の難しさ（これまでの記録から）と、得点の目安 */}
      <p className="text-[11px] sm:text-xs text-muted leading-snug">
        {rated ? (
          <>
            この記事は平均<span className="text-ink font-bold tabular-nums">{round.expected}</span>個目で正解
            （全体の平均{round.baseline}個目）。得点は難しさで補正されます
          </>
        ) : (
          <>この記事はまだ記録が少ないので、難しさの補正はありません</>
        )}
        ／刺す側は公開1個<span className="text-ink font-bold tabular-nums">{round.revealValue}</span>点
      </p>

      {/* 刺す側の順番 */}
      <ol className="flex flex-wrap items-center gap-1 text-[11px] sm:text-xs">
        <span className="text-muted mr-0.5">刺す順：</span>
        {round.revealers.map((r, i) => (
          <li
            key={i}
            className={`px-2 py-0.5 rounded-full border ${
              r.current ? "border-gold text-gold bg-gold/10 font-bold" : "border-line text-muted"
            }`}
          >
            {r.name}
            {r.isYou && "（あなた）"} <span className="tabular-nums">×{r.reveals}</span>
          </li>
        ))}
      </ol>

      {/* 最後に公開されたリンク。黒塗りの多い文章の中でも、何が公開されたかすぐ分かるように */}
      {lastToken && lastToken.k === "l" && lastToken.t !== undefined && (
        <div
          key={round.lastLink}
          className="wiki-latest rise-in flex items-center gap-2 rounded-lg px-3 py-2"
          aria-live="polite"
        >
          <span className="shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded bg-crimson text-white tabular-nums">
            {lastToken.order}個目
          </span>
          <span className="min-w-0 flex-1 truncate">
            <span className="text-xs text-muted">最新の公開：</span>
            <span className="font-display font-extrabold text-lg sm:text-xl text-ink">「{lastToken.t}」</span>
          </span>
          {lastToken.by && <span className="shrink-0 text-xs text-muted truncate max-w-[40%]">{lastToken.by}さん</span>}
        </div>
      )}

      {/* 刺される側の解答欄 */}
      {round.isGuesser && (
        <form
          className={`flex gap-2 transition-opacity ${canGuess ? "" : "opacity-50"}`}
          onSubmit={(e) => {
            e.preventDefault();
            void doGuess();
          }}
        >
          <input
            ref={inputRef}
            value={guess}
            onChange={(e) => setGuess(e.target.value)}
            disabled={!canGuess || sending}
            maxLength={60}
            placeholder={canGuess ? "記事名を入力" : "次のリンクの公開を待っています"}
            className="field flex-1 min-w-0 px-3 py-2.5 text-base"
            aria-label="記事名"
            enterKeyHint="send"
          />
          <button type="submit" disabled={!canGuess || sending || !guess.trim()} className="btn-gold shrink-0 px-4 py-2.5 text-sm sm:text-base">
            答える
          </button>
          <button type="button" disabled={!canGuess || sending} onClick={() => void doPass()} className="btn-ghost shrink-0 px-3 py-2.5 text-sm">
            パス
          </button>
        </form>
      )}

      {misses.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {/* はずれの減点の合計。当てたときの点から引かれる */}
          {penalty > 0 && (
            <span key={penalty} className="rise-in shrink-0 px-2 py-0.5 rounded-md bg-crimson text-white font-bold tabular-nums">
              はずれ{missCount}回 −{penalty}点
            </span>
          )}
          <ul className="contents">
            {misses.map((g, i) => (
              <li key={i} className="px-2 py-0.5 rounded-md border border-line bg-panel-2 text-muted">
                <span className="tabular-nums text-[10px] mr-1">{g.at}個目</span>
                {g.pass ? (
                  "パス"
                ) : (
                  <>
                    <span className="text-crimson line-through decoration-1">{g.text}</span>
                    <span className="ml-1 text-crimson font-bold tabular-nums">−{WIKI_MISS_PENALTY}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 自分の番・はずれの知らせ（少しだけ出て消える） */}
      {pop && (
        <div className="wiki-pop-wrap" aria-live="assertive">
          <div key={pop.id} className={`wiki-pop ${pop.kind === "miss" ? "wiki-pop-miss" : "wiki-pop-turn"}`}>
            {pop.kind === "miss" ? (
              <>
                <p className="font-display text-3xl sm:text-4xl font-extrabold tracking-widest">はずれ！</p>
                <p className="mt-1 text-sm sm:text-base font-bold">
                  {pop.who ? `${pop.who}さん ` : ""}「{pop.word}」
                </p>
                <p className="mt-0.5 text-2xl sm:text-3xl font-extrabold tabular-nums">−{WIKI_MISS_PENALTY}点</p>
              </>
            ) : (
              <>
                <p className="font-display text-3xl sm:text-4xl font-extrabold tracking-widest">あなたの番！</p>
                <p className="mt-1 text-sm sm:text-base font-bold">
                  {pop.kind === "reveal" ? "公開するリンクを選んでください" : "記事名を答えるか、パスしてください"}
                </p>
              </>
            )}
          </div>
        </div>
      )}

      <WikiArticleText
        tokens={round.tokens}
        lastLink={round.lastLink}
        followLast
        selected={picked}
        onPick={canReveal ? (i) => setPicked(i === picked ? null : i) : undefined}
      />

      <WikiScoreboard room={room} guesserId={round.guesserId} />

      {/* 刺す側: 選んだリンクを公開するボタン（画面の下に固定） */}
      {canReveal && (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-bg/95 border-t border-line backdrop-blur px-3 py-2.5 sm:py-3">
          <div className="max-w-3xl mx-auto flex items-center gap-2">
            <p className="flex-1 min-w-0 text-sm truncate">
              {pickedToken && pickedToken.k === "l" ? (
                <>
                  「<span className="font-bold text-gold-2">{pickedToken.t}</span>」を公開する
                </>
              ) : (
                <span className="text-muted">記事の中の青いリンクをタップして選んでください</span>
              )}
            </p>
            <button
              type="button"
              disabled={picked === null || sending}
              onClick={() => void doReveal()}
              className="btn-gold shrink-0 px-5 py-2.5 text-base tracking-widest"
            >
              公開する
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
