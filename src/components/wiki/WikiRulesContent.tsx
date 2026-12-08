import type { ReactNode } from "react";
import {
  WIKI_GUESS_SECONDS,
  WIKI_GUESSER_BASE,
  WIKI_GUESSER_MIN,
  WIKI_GUESSER_STEP,
  WIKI_MAX_PLAYERS,
  WIKI_MAX_REVEALS,
  WIKI_MIN_PLAYERS,
  WIKI_MISS_PENALTY,
  WIKI_REVEAL_POINTS,
  WIKI_REVEAL_POINTS_MAX,
  WIKI_REVEAL_POINTS_MIN,
  WIKI_REVEAL_SECONDS,
} from "@/lib/wiki/constants";

function RuleSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="font-display text-gold text-xs sm:text-sm font-bold tracking-[0.25em] mb-1.5">{title}</h3>
      <div className="text-sm text-ink/90 leading-relaxed space-y-1.5">{children}</div>
    </section>
  );
}

export default function WikiRulesContent() {
  return (
    <div className="space-y-4">
      <RuleSection title="どんなゲーム？">
        <p>
          Wikipedia の有名な記事の冒頭が、<strong className="text-gold">黒塗り</strong>で出題されます。
          参加者のうち1人が<strong className="text-gold">刺される側</strong>（記事を当てる人）、ほかの全員が
          <strong className="text-gold">刺す側</strong>です。{WIKI_MIN_PLAYERS}〜{WIKI_MAX_PLAYERS}人で遊べます。
        </p>
        <p className="text-muted text-xs">
          黒塗りは1文字ずつのマスに分かれていて、マスの数が文字数です（青いマスはまだ公開されていないリンク）。
          出題する記事は、ほとんどの人が名前を知っているものだけです。
        </p>
      </RuleSection>
      <RuleSection title="刺す側">
        <p>
          刺す側には記事の全文が見えています。順番に1人ずつ、記事の中の<strong className="text-gold">リンク（青い字）</strong>を1つ選んで公開します。
          公開できるのはリンクだけで、ほかの部分はずっと黒塗りのままです。記事名や読みのリンクは選べません。
        </p>
        <p className="text-muted text-xs">持ち時間は{WIKI_REVEAL_SECONDS}秒（最初だけ長め）。時間切れになると、ランダムなリンクが公開されます。</p>
      </RuleSection>
      <RuleSection title="刺される側">
        <p>
          リンクが1つ公開されるごとに、<strong className="text-gold">1回だけ</strong>記事名を答えられます（パスもできます）。
          はずれると、当てたときの点から<strong className="text-gold">{WIKI_MISS_PENALTY}点</strong>引かれます（パスは減点なし）。自信があるときに答えましょう。
        </p>
        <p className="text-muted text-xs">持ち時間は{WIKI_GUESS_SECONDS}秒。時間切れはパスになります。曖昧さ回避の「（漫画）」などは付けなくてかまいません。
          「愛知」→「愛知県」、「信長」→「織田信長」、「エジソン」→「トーマス・エジソン」、「キムタク」→「木村拓哉」のような
          ふだんの呼び方・読みがな・表記ゆれも正解です（はっきりしないものは AI が判定します）。
        </p>
      </RuleSection>
      <RuleSection title="得点">
        <p>
          当てたら、刺される側は<strong className="text-gold">{WIKI_GUESSER_BASE}点から、公開されたリンク1つにつき{WIKI_GUESSER_STEP}点ずつ減った点</strong>
          （最低{WIKI_GUESSER_MIN}点）から、はずれの減点を引いた点。早く当てるほど高得点です。
        </p>
        <p>
          刺す側は、<strong className="text-gold">自分が公開したリンクの数 × {WIKI_REVEAL_POINTS}点</strong>。ただし、当てられる直前に公開した人（ドボン）は、その半分です。
        </p>
        <p>
          {WIKI_MAX_REVEALS}個公開しても当てられなければ、刺される側は0点、刺す側は全員が「公開した数 × 1個の点」です。
        </p>
        <p>
          <strong className="text-gold">記事の難しさで補正</strong>します。みんなの記録から「この記事は平均何個目で当てられるか」を出し、
          刺される側は<strong className="text-gold">平均より何個早く当てたか</strong>で点が決まります（難しい記事で時間がかかっても大きくは負けず、簡単な記事ですぐ当てても大きくは勝てません）。
          刺す側の1個あたりの点も、難しい記事ほど低く、簡単な記事ほど高くなります（{WIKI_REVEAL_POINTS_MIN}〜{WIKI_REVEAL_POINTS_MAX}点）。
        </p>
        <p className="text-muted text-xs">
          記録が少ない記事は補正が小さめです。簡単すぎる・難しすぎると分かった記事は出題せず、人物とそれ以外の記事が偏らないように選びます。
        </p>
      </RuleSection>
      <RuleSection title="ゲームの流れ">
        <p>
          参加者全員が、ロビーで選んだ回数（1〜3回）ずつ刺される側になったらゲーム終了。合計点で順位が決まります。
        </p>
        <p>
          ゲームの途中からも参加できます。参加したその回から刺す側に加わり、刺される側の番も同じ回数ずつ回ってきます。
          途中で抜けることもできます（刺される側の人が抜けた回は中止で、得点はありません）。
        </p>
        <p className="text-muted text-xs">記事の文章は Wikipedia（CC BY-SA 4.0）のものです。答え合わせの画面で元の記事へのリンクを出します。</p>
      </RuleSection>
    </div>
  );
}
