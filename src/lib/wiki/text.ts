/**
 * 黒ひげWiki一発の記事の文章を、見せるかたまり（句読点・リンクでない文字・リンク）に分け、答えを照合する
 */
import type { WikiArticle } from "../types";
import { normalizeAnswer } from "../bomber/match";

/** いつも見せる文字（句読点・かっこ・空白など）。文の形だけは分かるようにする */
const PUNCT = /[\s、。，．,.・･「」『』（）()【】〈〉《》\[\]［］｛｝{}：:；;！？!?〜～…‥\-‐‑–—―−／/＝="“”'’]/u;

export type WikiRawToken = { k: "p"; t: string } | { k: "m"; t: string } | { k: "l"; i: number; t: string };

/** 句読点のかたまりと、それ以外（黒塗り）のかたまりに分ける */
function splitPlain(text: string, out: WikiRawToken[]): void {
  let buf = "";
  let punct = false;
  for (const ch of text) {
    const p = PUNCT.test(ch);
    if (buf && p !== punct) {
      out.push(punct ? { k: "p", t: buf } : { k: "m", t: buf });
      buf = "";
    }
    punct = p;
    buf += ch;
  }
  if (buf) out.push(punct ? { k: "p", t: buf } : { k: "m", t: buf });
}

/** 記事の文章をかたまりに分ける（リンクは1つのかたまり） */
export function wikiTokens(article: Pick<WikiArticle, "text" | "links">): WikiRawToken[] {
  const out: WikiRawToken[] = [];
  const order = article.links.map((l, i) => ({ s: l[0], e: l[1], i })).sort((a, b) => a.s - b.s);
  let pos = 0;
  for (const l of order) {
    if (l.s < pos || l.e <= l.s || l.e > article.text.length) continue;
    splitPlain(article.text.slice(pos, l.s), out);
    out.push({ k: "l", i: l.i, t: article.text.slice(l.s, l.e) });
    pos = l.e;
  }
  splitPlain(article.text.slice(pos), out);
  return out;
}

/** 記事名から、曖昧さ回避の「 (漫画)」などを外す */
export function coreTitle(title: string): string {
  return title.replace(/\s*\([^()]*\)$/, "").trim();
}

/**
 * 外国の人名の、ふだん呼ぶ部分（「トーマス・エジソン」の「エジソン」）。
 * 人物の記事で、記事名が「・」でつながったカタカナのときの最後の部分（2文字以上）
 */
export function wikiSurname(article: Pick<WikiArticle, "title" | "person">): string | null {
  if (!article.person) return null;
  const core = coreTitle(article.title);
  if (!/^[ァ-ヶー・＝=.．A-Za-z\s]+$/u.test(core) || !core.includes("・")) return null;
  const last = core.split("・").pop()!.trim();
  return [...last].length >= 2 ? last : null;
}

type Answerable = Pick<WikiArticle, "title" | "reading" | "aliases"> & { person?: boolean };

/** 正解にする書き方（正規化済み）: 記事名、曖昧さ回避を外した記事名、読み、別名、外国の人名なら名字 */
export function wikiAnswerForms(article: Answerable): Set<string> {
  const forms = new Set<string>();
  for (const s of [article.title, coreTitle(article.title), article.reading ?? "", ...article.aliases, wikiSurname(article) ?? ""]) {
    for (const v of [s, coreTitle(s)]) {
      const n = normalizeAnswer(v);
      if (n) forms.add(n);
    }
  }
  return forms;
}

export function isWikiCorrect(article: Answerable, input: string): boolean {
  const n = normalizeAnswer(input);
  if (!n) return false;
  return wikiAnswerForms(article).has(n);
}
