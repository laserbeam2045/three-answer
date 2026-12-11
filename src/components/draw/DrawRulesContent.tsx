import type { ReactNode } from "react";
import { DRAW_MAX_PLAYERS } from "@/lib/draw/constants";

function RuleSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="font-display text-gold text-xs sm:text-sm font-bold tracking-[0.25em] mb-1.5">{title}</h3>
      <div className="text-sm text-ink/90 leading-relaxed space-y-1.5">{children}</div>
    </section>
  );
}

export default function DrawRulesContent() {
  return (
    <div className="space-y-4">
      <RuleSection title="どんなゲーム？">
        <p>
          「ねこ」「かさ」のような<strong className="text-gold">簡単なお題</strong>の絵を描いて、
          <strong className="text-gold">AI に何の絵か当ててもらう</strong>レースです。1〜{DRAW_MAX_PLAYERS}人で遊べます。
        </p>
        <p>
          全員に同じお題が同じ順番で出ます。AI が当てたら次のお題へ。制限時間までに
          <strong className="text-gold">当ててもらえた絵の数</strong>が多い人の勝ちです（同じ数なら、先にその数に達した人が上）。
        </p>
      </RuleSection>
      <RuleSection title="描き方">
        <p>
          指（マウス）を画面から<strong className="text-gold">離すたびに</strong>、AI が絵を見て答えます。
          答えがお題と同じなら正解です。「子猫」「ネコ」のような言い方・書き方の違いも AI（Jev）が判定して正解にします。
        </p>
        <p>どうしても当ててもらえないお題は「パス」で飛ばせます（パスは数に入りません）。</p>
        <p>絵の中に文字（ひらがな・カタカナ・漢字・英字など）を書くと、AI が当てても認められません。</p>
        <p className="text-muted text-xs">ほかの人がいま描いている絵も見られます。まだ自分が着いていないお題名は隠れます。</p>
      </RuleSection>
      <RuleSection title="結果">
        <p>終わると順位と、当ててもらえた絵がみんなに公開されます。</p>
      </RuleSection>
    </div>
  );
}
