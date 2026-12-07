/**
 * 黒ひげWiki一発の記事の候補（サーバー専用。2MB ほどあるので、クライアントや一覧の取得からは import しない）。
 * 記事は Wikipedia 日本語版の冒頭部分（CC BY-SA 4.0）。tools/build-wiki-pool.mjs で作る
 */
import type { WikiArticle } from "../types";
import articles from "../../../data/wiki/articles.json";

const POOL = articles as unknown as WikiArticle[];

export function wikiPool(): WikiArticle[] {
  return POOL;
}
