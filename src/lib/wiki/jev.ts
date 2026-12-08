import type { WikiArticle } from "../types";
import { askJevNoul, JEV_MIN_PROBABILITY, type JevOptions } from "../bomber/jev";
import { normalizeAnswer } from "../bomber/match";
import { coreTitle, isWikiCorrect } from "./text";

/**
 * 黒ひげWiki一発の答えの表記ゆれを Jev（typesafe.ai の判断特化モデル）で判定する。
 * 手元の照合（isWikiCorrect）で一致しなかった答えだけをここに回す。
 * 「愛知→愛知県」「信長→織田信長」のような、同じものの別の呼び方を正解にする。
 * API キーが無い・通信に失敗したときは不正解（false）
 */

const CRITERIA = {
  true:
    "記事と同じものの、別の書き方・呼び方。例: 愛知→愛知県、仮面ライダー→仮面ライダーシリーズ（県・市・シリーズなどを省いた呼び方）、" +
    "信長→織田信長、エジソン→トーマス・エジソン、キムタク→木村拓哉（よく使われる呼び方・略称）、" +
    "あいちけん／Aichi→愛知県（読みがな・外国語の表記）、コンピューター→コンピュータ、安部晋三→安倍晋三（表記の違い・変換違い）",
  false:
    "記事とは別のもの。例: 大阪城→大阪府、東京→東京タワー（関係はあるが別のもの）、豊臣→豊臣秀吉（一部分だけで、ほかの人とも区別できない）、" +
    "名古屋→愛知県（中にあるもの・近いもの）、果物→リンゴ（意味が広い言葉）、小泉進次郎→小泉純一郎（別の人物）、" +
    "えひめ→愛知県（読みが違う）",
};

const cache = new Map<string, boolean>();
const CACHE_LIMIT = 2000;

/** 記事の最初の文（何の記事かを Jev に伝える。長すぎるときは切る） */
function firstSentence(text: string): string {
  const s = text.split("。")[0];
  return s.length > 120 ? `${s.slice(0, 120)}…` : `${s}。`;
}

/** 答えが記事名の別の書き方なら true。手元の照合で正解になる答えは聞かずに true */
export async function judgeWikiWithJev(
  article: Pick<WikiArticle, "title" | "reading" | "aliases" | "text" | "person">,
  input: string,
  opts: JevOptions = {}
): Promise<boolean> {
  if (isWikiCorrect(article, input)) return true;
  const normalized = normalizeAnswer(input);
  if (!normalized) return false;
  const cacheKey = `${article.title}\u0000${normalized}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;

  const title = coreTitle(article.title);
  const answers = await askJevNoul(
    [
      "Wikipedia の記事名を当てるクイズ。",
      `正解の記事: 「${article.title}」（${firstSentence(article.text)}）`,
      `プレイヤーの答え: 「${input}」`,
    ].join("\n"),
    {
      same: {
        type: "noul",
        instructions: `答え「${input}」は、記事「${title}」と同じものを指す、別の書き方・呼び方か？`,
        criteria: CRITERIA,
      },
    },
    opts
  );
  // 判定できなかったときは、次の問い合わせでやり直せるよう覚えない
  if (!answers) return false;
  const ok = (answers.same ?? 0) >= JEV_MIN_PROBABILITY;
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(cacheKey, ok);
  return ok;
}
