import type { ReactNode } from "react";
import { SHIRI_MAX_PLAYERS, SHIRI_MIN_PLAYERS, SHIRI_START_WORD } from "@/lib/shiri/constants";

function RuleSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="font-display text-gold text-xs sm:text-sm font-bold tracking-[0.25em] mb-1.5">{title}</h3>
      <div className="text-sm text-ink/90 leading-relaxed space-y-1.5">{children}</div>
    </section>
  );
}

export default function ShiriRulesContent() {
  return (
    <div className="space-y-4">
      <RuleSection title="どんなゲーム？">
        <p>
          <strong className="text-gold">絵だけでしりとりをつなぐ</strong>協力ゲームです。{SHIRI_MIN_PLAYERS}〜{SHIRI_MAX_PLAYERS}人で遊べます。
        </p>
        <p>
          順番に1枚ずつ絵を描きます。描く人に見えるのは<strong className="text-gold">前の人の絵だけ</strong>。
          それが何の絵かを考えて、その<strong className="text-gold">最後の文字から始まるもの</strong>を描きます。
          最初の人は「{SHIRI_START_WORD}」の「り」から始めます。
        </p>
      </RuleSection>
      <RuleSection title="描き方">
        <p>描いたら、何を描いたかを<strong className="text-gold">ひらがなかカタカナで入力</strong>して次の人へ回します。入力した言葉は最後まで誰にも見えません。</p>
        <p>「ん」で終わる言葉は使えません。絵の中に文字を書くと受け付けられません（AI が確かめます）。</p>
        <p className="text-muted text-xs">時間切れになったり「パス」したりすると、その人は描かずに次の人へ回ります。</p>
      </RuleSection>
      <RuleSection title="答え合わせ">
        <p>
          全員描き終えたら、みんなの絵と言葉を順に公開します。前の言葉の最後の文字と、次の言葉の最初の文字が合っていればつながり。
          <strong className="text-gold">いくつつながったか</strong>がみんなの記録です（「が」と「か」のような濁点・半濁点の違いはつながりとみなします）。
        </p>
      </RuleSection>
    </div>
  );
}
