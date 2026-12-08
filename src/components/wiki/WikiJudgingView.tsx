"use client";

import { useState } from "react";
import Confetti from "@/components/Confetti";
import OrnateTitle from "@/components/OrnateTitle";
import WikiArticleText from "@/components/wiki/WikiArticleText";
import { WikiScoreboard } from "@/components/wiki/WikiPlayersPanel";
import type { UseRoomResult } from "@/hooks/useRoom";

/** 記事の出典（CC BY-SA 4.0 の表示） */
export function WikiCredit({ title, url }: { title: string; url: string }) {
  return (
    <p className="text-[11px] text-muted text-center leading-relaxed">
      出典：
      <a href={url} target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">
        Wikipedia日本語版「{title}」
      </a>
      （
      <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.ja" target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">
        CC BY-SA 4.0
      </a>
      ）。冒頭部分を抜粋
    </p>
  );
}

/** 黒ひげWiki一発の答え合わせ。記事名・全文・この回の得点を見せる */
export default function WikiJudgingView({ room }: { room: UseRoomResult }) {
  const { state, send } = room;
  const [sending, setSending] = useState(false);
  const judged = state?.wiki.judged ?? null;
  if (!state || !judged) return null;

  const correct = judged.status === "correct";
  const cancelled = judged.status === "cancelled";
  const isLast = state.wiki.remainingTurns === 0;
  // 最後に公開されたリンク（当てられた回はドボンになったリンク）を目立たせる
  let lastLink: number | null = null;
  let lastOrder = 0;
  for (const t of judged.tokens) {
    if (t.k === "l" && t.order !== undefined && t.order > lastOrder) {
      lastOrder = t.order;
      lastLink = t.i;
    }
  }
  const youWon = (correct && judged.guesserIsYou) || (judged.status === "missed" && !judged.guesserIsYou && judged.points.some((p) => p.isYou));

  const onNext = () => {
    if (sending) return;
    setSending(true);
    void send({ type: "next" }).then((ok) => {
      if (!ok) setSending(false);
    });
  };

  return (
    <div className="flex-1 w-full max-w-3xl mx-auto flex flex-col items-center gap-3 sm:gap-5 px-3 sm:px-6 py-3 sm:py-6">
      {youWon && <Confetti fireKey={`wiki-${judged.qIndex}`} intensity={1} />}
      <div className="w-full text-center">
        <OrnateTitle className="mb-2">答え合わせ</OrnateTitle>
      </div>

      {cancelled ? (
        <p className="text-center text-sm text-muted">刺される側の人が抜けたので、この回は中止です（得点はありません）。</p>
      ) : (
        <div className={correct ? "rays" : ""}>
          <div className={`seal-slam seal text-3xl sm:text-5xl whitespace-nowrap ${correct ? "seal-ng" : "gold-glow burst-ring seal-ok"}`}>
            <span className="seal-mark">{correct ? "⚔" : "○"}</span>
            {correct ? "ドボン！" : "逃げ切り！"}
          </div>
        </div>
      )}

      <div className="text-center">
        <p className="text-xs text-muted">正解の記事</p>
        <a
          href={judged.url}
          target="_blank"
          rel="noopener noreferrer"
          className="rise-in inline-block font-display text-2xl sm:text-3xl font-extrabold text-gilt underline decoration-gold-3/50 underline-offset-4"
        >
          {judged.title}
        </a>
        {!cancelled && (
          <p className="text-sm mt-1.5">
            {correct ? (
              <>
                <span className="font-bold">{judged.guesserName}</span>さんが、{judged.revealedCount}個目の公開で当てました！
                {judged.dobonName && (
                  <span className="block text-crimson font-bold mt-0.5">
                    ドボン：{judged.dobonName}さん{judged.dobonIsYou && "（あなた）"}
                  </span>
                )}
              </>
            ) : (
              <>
                刺す側が{judged.revealedCount}個のリンクを公開して、最後まで逃げ切りました！
              </>
            )}
          </p>
        )}
      </div>

      {!cancelled && (
        <section className="w-full ornate-2 p-3 sm:p-4">
          <h3 className="text-center text-sm font-bold mb-2">この回の得点</h3>
          <ul className="flex flex-col gap-1">
            {judged.points.map((p, i) => (
              <li key={i} className={`slot ${p.isYou ? "slot-you" : ""} flex items-center gap-2 px-3 py-1.5 text-sm`}>
                <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded border ${p.role === "guesser" ? "border-crimson text-crimson" : "border-line text-muted"}`}>
                  {p.role === "guesser" ? "刺される側" : "刺す側"}
                </span>
                <span className="font-bold truncate min-w-0">
                  {p.name}
                  {p.isYou && <span className="text-gold font-normal">（あなた）</span>}
                </span>
                {p.role === "revealer" && (
                  <span className="text-xs text-muted shrink-0 tabular-nums">
                    公開 {p.reveals}個 × {judged.revealValue}点
                  </span>
                )}
                {p.dobon && <span className="text-xs text-crimson font-bold shrink-0">ドボン</span>}
                <span className="ml-auto shrink-0 font-display font-extrabold text-gold-2 tabular-nums">+{p.points}</span>
              </li>
            ))}
          </ul>
          {/* 点の内訳: 記事の難しさの補正と、はずれの減点 */}
          <p className="mt-2 text-[11px] sm:text-xs text-muted text-center leading-relaxed">
            {judged.expected !== judged.baseline ? (
              <>
                この記事は平均{judged.expected}個目で正解（全体の平均{judged.baseline}個目）。
                {judged.expected > judged.baseline ? "難しい記事なので、刺される側の点を上乗せ" : "簡単な記事なので、刺される側の点を割り引き"}
                しています。
              </>
            ) : (
              <>この記事はまだ記録が少ないので、難しさの補正はありません。</>
            )}
            {correct && judged.misses > 0 && (
              <span className="block text-crimson">
                はずれ{judged.misses}回で −{judged.missPenalty}点
              </span>
            )}
          </p>
        </section>
      )}

      {judged.guesses.some((g) => !g.pass) && (
        <ul className="flex flex-wrap justify-center gap-1.5 text-xs">
          {judged.guesses
            .filter((g) => !g.pass)
            .map((g, i) => (
              <li key={i} className={`px-2 py-0.5 rounded-md border ${g.correct ? "border-gold text-gold" : "border-line text-muted"}`}>
                <span className="tabular-nums text-[10px] mr-1">{g.at}個目</span>
                {g.text}
                {g.correct ? " ○" : " ×"}
                {g.ai && (
                  <span className="ml-1 text-[10px] text-muted" title="表記ゆれをAIで判定して正解にしました">
                    （AI判定）
                  </span>
                )}
              </li>
            ))}
        </ul>
      )}

      <div className="w-full">
        <WikiArticleText tokens={judged.tokens} lastLink={lastLink} showBy />
        <div className="mt-2">
          <WikiCredit title={judged.title} url={judged.url} />
        </div>
      </div>

      <div className="mt-auto pt-2 flex flex-col items-center gap-3 w-full">
        {state.you.isHost ? (
          <button type="button" onClick={onNext} disabled={sending} className="btn-gold text-lg px-10 py-3">
            {sending ? "読み込み中…" : isLast ? "結果発表へ" : "次の出題へ"}
          </button>
        ) : (
          <p className="text-muted text-sm">ルーム作成者の操作待ち…</p>
        )}
        <WikiScoreboard room={room} />
      </div>
    </div>
  );
}
