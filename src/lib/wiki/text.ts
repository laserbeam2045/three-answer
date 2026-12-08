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

type Answerable = Pick<WikiArticle, "title" | "reading" | "aliases"> & { person?: boolean; text?: string };

/**
 * 省いて答えてもよい語尾（「愛知県」→「愛知」、「仮面ライダーシリーズ」→「仮面ライダー」）と、読みでの書き方。
 * 長いものから順に試す。「〜山」「〜島」は読みが「さん」「しま」などのとき（「函館山（はこだてやま）」は「函館」と別物）だけ
 */
const OPTIONAL_SUFFIXES: [string, string[]][] = [
  ["特別市", ["とくべつし"]],
  ["シリーズ", ["シリーズ"]],
  ["合衆国", ["がっしゅうこく"]],
  ["王国", ["おうこく"]],
  ["連邦", ["れんぽう"]],
  ["諸島", ["しょとう"]],
  ["温泉", ["おんせん"]],
  ["県", ["けん"]],
  ["府", ["ふ"]],
  ["都", ["と"]],
  ["市", ["し"]],
  ["町", ["まち", "ちょう"]],
  ["村", ["むら", "そん"]],
  ["区", ["く"]],
  ["山", ["さん", "ざん"]],
  ["島", ["しま", "じま", "とう"]],
];

/**
 * 語尾を省いた書き方（記事名と読み）。省いたあとの記事名が1文字になるもの（「桜島」→「桜」）は、
 * 読みも含めて使わない（「さくら」で「桜島」が正解になってしまうため）
 */
function withoutSuffix(title: string, reading: string): string[] {
  for (const [suffix, kana] of OPTIONAL_SUFFIXES) {
    if (!title.endsWith(suffix)) continue;
    const r = kana.map(normalizeAnswer).find((k) => reading.endsWith(k));
    // 「山」「島」は、読みで語尾だと分かるときだけ
    if ((suffix === "山" || suffix === "島") && !r) return [];
    const base = title.slice(0, -suffix.length);
    if ([...base].length < 2) return [];
    const out = [base];
    if (r && [...reading.slice(0, -r.length)].length >= 2) out.push(reading.slice(0, -r.length));
    return out;
  }
  return [];
}

/**
 * 日本の人名の下の名前（「織田信長」の「信長」、読み「のぶなが」）。冒頭が「織田 信長（おだ のぶなが）」の形のときだけ。
 * 1文字の名前（「太宰治」の「治」）は短すぎるので使わない
 */
export function wikiGivenName(article: Answerable): string[] {
  if (!article.person || !article.text) return [];
  const m = article.text.match(/^(\p{Script=Han}{1,4}) (\p{Script=Han}{2,4})[（(]/u);
  if (!m || m[1] + m[2] !== coreTitle(article.title)) return [];
  const out = [m[2]];
  const parts = (article.reading ?? "").split(" / ")[0].trim().split(/\s+/);
  if (parts.length === 2 && [...parts[1]].length >= 2) out.push(parts[1]);
  return out;
}

const KANJI_DIGIT: Record<string, string> = { 〇: "0", 一: "1", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9" };

/**
 * 照合用の書き方。表記ゆれの吸収（normalizeAnswer）に加えて、
 * 漢数字と算用数字（「第二次」と「第2次」）、「ヶ・ケ・が」（「関ヶ原」と「関ケ原」「関が原」）を同じにする
 */
function wikiKey(s: string): string {
  return normalizeAnswer(s)
    .replace(/[〇一二三四五六七八九]/g, (c) => KANJI_DIGIT[c])
    .replace(/(?<=\p{Script=Han})[けが](?=\p{Script=Han})/gu, "が");
}

/** 長音を省いた書き方（「コンピュータ」と「コンピューター」、「ケネディ」と「ケネディー」）。3文字以上のときだけ使う */
function wikiLooseKey(s: string): string {
  const k = wikiKey(s.replace(/[ーｰ－‐-]/g, ""));
  return [...k].length >= 3 ? k : "";
}

/** 正解にする書き方（照合用の形にする前）: 記事名、曖昧さ回避を外した記事名、読み、別名、名字・名前、語尾を省いたもの */
function wikiAnswerTexts(article: Answerable): string[] {
  const core = coreTitle(article.title);
  const reading = article.reading ?? "";
  const texts = [article.title, core, reading, ...article.aliases, wikiSurname(article) ?? "", ...wikiGivenName(article)];
  texts.push(...withoutSuffix(core, normalizeAnswer(reading)));
  return texts.filter(Boolean);
}

/** 正解にする書き方を照合用の形にしたもの。exact はそのまま、loose は長音を省いた形 */
export function wikiAnswerKeys(article: Answerable): { exact: Set<string>; loose: Set<string> } {
  const texts = wikiAnswerTexts(article);
  return {
    exact: new Set(texts.map(wikiKey).filter(Boolean)),
    loose: new Set(texts.map(wikiLooseKey).filter(Boolean)),
  };
}

/** 入力が、照合用の形（wikiAnswerKeys）のどれかに当たるか */
export function matchWikiKeys(keys: { exact: Set<string>; loose: Set<string> }, input: string): boolean {
  const n = wikiKey(input);
  if (!n) return false;
  if (keys.exact.has(n)) return true;
  const loose = wikiLooseKey(input);
  return !!loose && keys.loose.has(loose);
}

export function isWikiCorrect(article: Answerable, input: string): boolean {
  return matchWikiKeys(wikiAnswerKeys(article), input);
}
