#!/usr/bin/env node
/**
 * 黒ひげWiki一発の出題用の記事データ（data/wiki/articles.json）を作る。
 *
 * 1. 日本語版 Wikipedia の月ごとの閲覧数上位1000記事（Wikimedia の pageviews API）を過去 MONTHS か月分集め、
 *    MIN_MONTHS か月以上上位に入った記事を「定番の有名な記事」とする（その月のニュースだけで話題になった記事を除く）
 * 2. 記事の冒頭（概要）の文章・別名（リダイレクト）を MediaWiki API で取り、出題に向かない記事を除く
 * 3. 冒頭の文章を SOFT_CHARS 字（リンクが足りなければ MAX_CHARS 字）ほどに切り、記事名の読み（冒頭のかっこ内）を取り出して保存する
 *
 * 文章は Wikipedia のもの（CC BY-SA 4.0）。ゲームの答え合わせで記事へのリンクと出典を出す。
 * 使い方: node tools/build-wiki-pool.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const MONTHS = 36;
const MIN_MONTHS = 4;
const MIN_CHARS = 60;
/** 文章の長さ。ふだんは SOFT_CHARS 字まで、公開できるリンクが足りない記事だけ MAX_CHARS 字まで */
const SOFT_CHARS = 650;
const MAX_CHARS = 900;
const UA = "three-answer/0.1 (https://github.com/laserbeam2045/three-answer; quiz game data build)";
const OUT = process.env.WIKI_OUT ? path.resolve(process.env.WIKI_OUT) : path.join(process.cwd(), "data", "wiki", "articles.json");
const CACHE = path.join(process.cwd(), "tools", "mined", "wiki");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, cacheName) {
  const file = cacheName && path.join(CACHE, cacheName);
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  for (let attempt = 0; ; attempt++) {
    let res;
    let json;
    try {
      res = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA } });
      if (res.ok) json = await res.json();
    } catch (e) {
      // 通信が途中で切れたときは、少し待って取り直す
      if (attempt >= 8) throw e;
      await sleep(5000 * (attempt + 1));
      continue;
    }
    if (res.ok) {
      if (file) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(json));
      }
      await sleep(80);
      return json;
    }
    if (attempt >= 8) throw new Error(`${res.status} ${url}`);
    // 混んでいる（429）ときは、指示された秒数か、だんだん長く待ってから取り直す
    const retry = Number(res.headers.get("retry-after"));
    await sleep(Math.max(retry > 0 ? retry * 1000 : 0, 5000 * (attempt + 1)));
  }
}

// ---------- 1. 閲覧数の上位 ----------

/** 記事ではないページ・出題に向かないページ（一覧、年、日付など） */
function skipTitle(t) {
  if (t === "メインページ" || t === "-") return true;
  if (/^(特別|Wikipedia|ファイル|File|Help|ヘルプ|Category|カテゴリ|Template|Portal|ポータル|プロジェクト|利用者|ノート|MediaWiki|Special|モジュール|Draft):/i.test(t)) return true;
  if (/一覧|の登場人物|のエピソード|の楽曲|のディスコグラフィ|の受賞|の選手|の記録|の作品$/.test(t)) return true;
  if (/^\d{1,4}年(代)?$|^\d{1,2}月\d{1,2}日$|^\d{1,2}月$|^紀元前/.test(t)) return true;
  if (/^(第\d+回|\d{4}年の)/.test(t)) return true;
  if (/事件|殺人|事故$/.test(t)) return true;
  return false;
}

async function popularTitles() {
  const counts = new Map();
  const now = new Date();
  for (let i = 1; i <= MONTHS; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/ja.wikipedia/all-access/${y}/${m}/all-days`;
    const json = await getJson(url, `top-${y}-${m}.json`);
    for (const a of json.items[0].articles) {
      const t = a.article.replace(/_/g, " ");
      if (skipTitle(t)) continue;
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    process.stderr.write(`top ${y}-${m}\n`);
  }
  return [...counts].filter(([, c]) => c >= MIN_MONTHS).map(([t, c]) => ({ title: t, months: c }));
}

// ---------- 2. 記事の中身 ----------

const API = "https://ja.wikipedia.org/w/api.php";

async function fetchPages(titles) {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    prop: "extracts|pageprops|redirects",
    exintro: "1",
    explaintext: "1",
    exlimit: "20",
    rdlimit: "max",
    rdnamespace: "0",
    ppprop: "disambiguation|wikibase_item",
    redirects: "1",
    titles: titles.join("|"),
  });
  const pages = new Map();
  let cont = {};
  for (let guard = 0; guard < 30; guard++) {
    const qs = new URLSearchParams({ ...Object.fromEntries(params), ...cont });
    const json = await getJson(`${API}?${qs}`, `query/${createHash("sha1").update(qs.toString()).digest("hex")}.json`);
    for (const p of json.query?.pages ?? []) {
      const cur = pages.get(p.pageid) ?? { id: p.pageid, title: p.title, redirects: [] };
      if (p.extract) cur.extract = p.extract;
      if (p.pageprops && "disambiguation" in p.pageprops) cur.disambiguation = true;
      if (p.pageprops?.wikibase_item) cur.qid = p.pageprops.wikibase_item;
      if (p.missing) cur.missing = true;
      for (const r of p.redirects ?? []) cur.redirects.push(r.title);
      pages.set(p.pageid, cur);
    }
    if (!json.continue) break;
    cont = json.continue;
  }
  return [...pages.values()];
}

// ---------- 3. 出題用に整える ----------

/** 出題に向かない内容（アダルト、凄惨な事件など） */
const NG = /AV女優|セクシー女優|アダルトビデオ|アダルトゲーム|ポルノ|性風俗|風俗店|風俗嬢|成人向け|殺人事件|連続殺人|死刑囚|殺害された|自殺した|テロ事件|虐殺事件|性的(?:行為|暴行|虐待|関係|描写|搾取|嫌がらせ|被害|加害)|わいせつ|性行為|性交|性器|自慰|手淫|陰茎|陰核|陰部|膣|射精|精液|勃起|乳首|乳房|性感帯|売春|買春|オーガズム|フェラチオ|クンニ|(?<![ァ-ヶー])アナル(?![ァ-ヶー])|ヌード|(?<![ァ-ヶー])エロ(?![ァ-ヶー])|エロス|官能小説|緊縛|処女喪失|童貞|避妊|コンドーム|ストリップ(?:劇場|ショー|ティーズ)|ソープランド|まんこ|ちんこ|おっぱい|グラビアアイドル/;
/** 出題する文章（冒頭の要約だけでなく、足した節も含む）に出てきたら外す言葉 */
const TEXT_NG = /(?<!カップ)ヌード|風俗嬢/;
/** 記事名が長すぎるもの（長いライトノベルの題など）は当てにくいので除く */
const MAX_TITLE = 20;


/** 記事名の読み（冒頭の「記事名（よみ、…）」のかっこの最初の部分がかなのとき） */
function readingOf(text) {
  const m = text.match(/^[^（(\n]{1,60}?[（(]([^）)]*)[）)]/);
  if (!m) return null;
  const first = m[1].split(/[、，,;；/／]/)[0].trim();
  // 漢字・数字・「英:」のような言語名を含まず、かなが2字以上あれば読みとみなす
  if (/[\p{Script=Han}0-9０-９:：]/u.test(first)) return null;
  if ((first.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? []).length < 2) return null;
  return first;
}
const MIN_LINKS = 15;
const ENOUGH_LINKS = 30;
/** 冒頭部分だけではリンクが足りないときに足す、続きの節の数 */
const MAX_EXTRA_SECTIONS = 4;

// ---------- 4. 冒頭部分の HTML から、文章とリンクの位置を取り出す ----------

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === "#"
      ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      : ENT[e] ?? m,
  );
const VOID = new Set(["br", "img", "link", "meta", "wbr", "hr", "input", "source", "col", "area"]);
const attr = (a, name) => {
  const m = a.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decode(m[1]) : null;
};
const NS = /^(ファイル|File|画像|Image|Help|ヘルプ|Wikipedia|Category|カテゴリ|Template|Portal|特別|Special|プロジェクト|利用者|ノート|MediaWiki|Module|モジュール|Wiktionary|wikt|commons|s|b|q|n|v|en|de|fr):/i;

/** 冒頭部分の HTML の段落（表や囲みの中は除く）を、文章・リンク・太字の位置にする */
function parseLead(html) {
  const paras = [];
  const stack = [];
  let cur = null; // 読み取り中の段落
  let skip = 0; // 脚注など、読み飛ばす要素の中
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"]|"[^"]*")*?)(\/?)>|<!--[\s\S]*?-->|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[5] !== undefined) {
      if (cur && !skip) {
        for (const ch of decode(m[5]).replace(/[\n\r\t]/g, "")) {
          const c = ch === " " || ch === " " || ch === "​" ? " " : ch;
          if (c === " " && (cur.text === "" || cur.text.endsWith(" "))) continue;
          cur.text += c;
        }
      }
      continue;
    }
    if (!m[2]) continue; // コメント
    const tag = m[2].toLowerCase();
    if (m[1]) {
      // 閉じタグ
      let i = stack.length - 1;
      while (i >= 0 && stack[i].tag !== tag) i--;
      if (i < 0) continue;
      while (stack.length > i) {
        const e = stack.pop();
        if (e.skip) skip--;
        if (cur && e.link) cur.links.push({ s: e.start, e: cur.text.length, target: e.link });
        if (cur && e.bold) cur.bold.push({ s: e.start, e: cur.text.length });
        if (e.para && cur) {
          cur.text = cur.text.trimEnd();
          // 数式を含む段落は、数式を抜くと文がおかしくなるので使わない
          if (cur.text && !cur.math) paras.push(cur);
          cur = null;
        }
      }
      continue;
    }
    if (VOID.has(tag) || m[4]) continue;
    const a = m[3];
    const cls = attr(a, "class") ?? "";
    const style = attr(a, "style") ?? "";
    const e = { tag, skip: false };
    if (tag === "p" && !cur && stack.length === 1) {
      e.para = true;
      cur = { text: "", links: [], bold: [] };
    } else if (
      tag === "style" || tag === "script" || tag === "math" || tag === "rt" || tag === "rp" ||
      (tag === "sup" && /reference|noprint|Template|Inline/.test(cls)) ||
      /noprint|mw-ref|reference|sortkey|metadata|mwe-math|\berror\b|cite-error/.test(cls) ||
      /display:\s*none/.test(style)
    ) {
      e.skip = true;
      skip++;
      if (cur && (tag === "math" || /mwe-math/.test(cls))) cur.math = true;
    } else if (cur && tag === "a") {
      const href = attr(a, "href") ?? "";
      if (href.startsWith("/wiki/")) {
        const target = decodeURIComponent(href.slice(6).split("#")[0]).replace(/_/g, " ");
        if (target && !NS.test(target)) {
          e.link = target;
          e.start = cur.text.length;
        }
      }
    } else if (cur && tag === "b") {
      e.bold = true;
      e.start = cur.text.length;
    }
    stack.push(e);
  }
  return paras;
}

/** 比べるための表記ゆれ消し（全角半角・大文字小文字・カタカナ/ひらがな・空白や記号） */
const fold = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・･\-‐－ー=＝'’"“”.,、。!！?？:：;；()（）「」『』【】〈〉《》\[\]]/g, "");

const coreTitle = (t) => t.replace(/\s*\([^()]*\)$/, "").trim();

/** 段落をつなぎ、文の切れ目で切り、公開できるリンク（答えそのものを含まないもの）を決める */
function buildArticle(page, paras) {
  let text = "";
  const links = [];
  const answer = []; // 記事名そのもの（冒頭の太字）と、その直後のかっこ内の読み・外国語名
  paras.forEach((p, pi) => {
    if (pi > 0) text += "\n";
    const off = text.length;
    text += p.text;
    for (const l of p.links) if (l.e > l.s) links.push({ s: l.s + off, e: l.e + off, target: l.target });
    if (pi === 0) for (const b of p.bold) if (b.e > b.s) answer.push([b.s + off, b.e + off]);
  });
  if (answer.length) {
    let i = answer[0][1];
    while (/[』」\s]/.test(text[i] ?? "")) i++;
    if (text[i] === "（" || text[i] === "(") {
      let depth = 0;
      let j = i;
      for (; j < text.length; j++) {
        if ("（(".includes(text[j])) depth++;
        else if ("）)".includes(text[j]) && --depth === 0) break;
      }
      let s = i + 1;
      for (let k = i + 1; k <= j; k++) {
        if (k === j || "、,;；".includes(text[k])) {
          if (!/[0-9０-９]/.test(text.slice(s, k))) answer.push([s, k]);
          s = k + 1;
        }
      }
    }
  }
  const title = page.title;
  const names = [title, coreTitle(title)].map(fold).filter((n) => n.length >= 1);
  const revealable = (l) => {
    if (answer.some(([s, e]) => l.s < e && s < l.e)) return false;
    const t = fold(text.slice(l.s, l.e));
    if (!t) return false;
    if (coreTitle(l.target) === coreTitle(title)) return false;
    return !names.some((n) => t.includes(n) || (t.length >= 2 && n.includes(t) && t.length >= n.length / 2));
  };
  const open = links.filter(revealable);

  // 文の切れ目で切る：リンクが十分にあり、長すぎないところまで。
  // ふだんは SOFT_CHARS 字まで。そこまでで公開できるリンクが MIN_LINKS 個に届かない記事だけ、MAX_CHARS 字まで延ばす
  const ends = [];
  for (let i = 0; i < text.length; i++) if (text[i] === "。" || text[i] === "\n") ends.push(i + 1);
  ends.push(text.length);
  let cut = text.length;
  let softOk = null;
  for (const end of ends) {
    if (end > MAX_CHARS && end !== ends[0]) {
      cut = Math.max(...ends.filter((x) => x <= MAX_CHARS), ends[0]);
      break;
    }
    const n = open.filter((l) => l.e <= end).length;
    if (end >= MIN_CHARS && n >= ENOUGH_LINKS) { cut = end; break; }
    if (end <= SOFT_CHARS || end === ends[0]) {
      if (n >= MIN_LINKS) softOk = end;
      continue;
    }
    if (softOk !== null) { cut = softOk; break; }
    if (n >= MIN_LINKS) { cut = end; break; }
  }
  const body = text.slice(0, cut).replace(/\n+$/, "");
  const kept = open.filter((l) => l.e <= body.length).map((l) => [l.s, l.e]);
  return { text: body, links: kept };
}

/** Wikidata の項目ごとの、その記事がある言語版 Wikipedia の数（世界的な知名度の目安） */
async function langCounts(qids) {
  const counts = new Map();
  for (let i = 0; i < qids.length; i += 50) {
    const ids = qids.slice(i, i + 50).join("|");
    const qs = new URLSearchParams({ action: "wbgetentities", format: "json", ids, props: "sitelinks" });
    const json = await getJson(`https://www.wikidata.org/w/api.php?${qs}`, `wd/${createHash("sha1").update(ids).digest("hex")}.json`);
    for (const [id, e] of Object.entries(json.entities ?? {})) {
      const keys = Object.keys(e.sitelinks ?? {});
      counts.set(id, keys.filter((k) => /wiki$/.test(k) && !/^(commons|species|meta|wikidata|mediawiki|sources|outreach|incubator)wiki$/.test(k)).length);
    }
  }
  return counts;
}

/**
 * 人物の記事か。冒頭が「名前（よみ、1990年〈…〉1月1日 - ）は、」の形か、最初の文が「〜の武将である」のような書き方。
 * 出題で人物とそれ以外の偏りをならすのと、外国の人名を名字だけでも正解にするのに使う
 */
const PERSON_ROLE =
  /(武将|大名|戦国大名|政治家|作家|小説家|詩人|歌人|俳人|画家|絵師|浮世絵師|僧|僧侶|天皇|皇帝|皇后|女王|国王|王妃|将軍|軍人|武士|剣客|剣術家|志士|実業家|発明家|科学者|物理学者|化学者|医師|医学者|細菌学者|教育者|思想家|哲学者|作曲家|音楽家|歌手|俳優|女優|タレント|司会者|漫画家|アニメーター|映画監督|野球選手|プロ野球選手|サッカー選手|棋士|政治指導者|独裁者|革命家|探検家|航海者|商人|茶人|学者|国学者|蘭学者|測量家|旅行家|預言者|宗教家|指導者|皇族|貴族|公卿|女官|女房|随筆家|劇作家|芸術家|彫刻家|魚類学者)(である|であった|の一人|で、|。)/;
const isPerson = (title, text) => {
  if (/(時代|戦争|の戦い|の乱|の変|事件|条約)$/.test(title)) return false;
  if (/^[^（(\n]{1,40}[（(][^）)\n]*\d{3,4}年[^）)\n]*[-–—〜～]/.test(text)) return true;
  const first = text.split("。")[0] + "。";
  return PERSON_ROLE.test(first) && !/(童話|物語|職業|資格|作品)/.test(first);
};

/**
 * 出題する記事の一覧（tools/wiki-famous.txt と、身近な言葉の tools/wiki-basic.txt）。誰もが知っている題材だけを人の目で選んだもの。
 * 一部の人しか知らないような固有名詞は入れない。候補の確認には WIKI_ALL=1 で全件を書き出し、langs（記事がある言語版の数）や
 * months（閲覧数の上位1000に入った月の数）を目安にする
 */
const FAMOUS = new Set(
  ["wiki-famous.txt", "wiki-basic.txt"].flatMap((name) =>
    fs
      .readFileSync(path.join(process.cwd(), "tools", name), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#")),
  ),
);

async function fetchSection(page, n) {
  const qs = new URLSearchParams({
    action: "parse",
    format: "json",
    formatversion: "2",
    pageid: String(page.id),
    prop: "text",
    section: String(n),
    disableeditsection: "1",
    disablelimitreport: "1",
  });
  const json = await getJson(`${API}?${qs}`, n === 0 ? `parse/${page.id}.json` : `parse/${page.id}-s${n}.json`);
  return json.parse?.text ?? "";
}

/**
 * 出題に使う段落。冒頭部分だけでは公開できるリンクが足りない記事（有名でも冒頭が短い記事が多い）は、
 * 続く節（MAX_EXTRA_SECTIONS 個まで）の段落も足す（数式を含む段落は parseLead が除く）
 */
async function articleParas(page) {
  const paras = parseLead(await fetchSection(page, 0));
  const count = () => paras.reduce((n, p) => n + p.links.length, 0);
  for (let n = 1; n <= MAX_EXTRA_SECTIONS && count() < ENOUGH_LINKS; n++) {
    paras.push(...parseLead(await fetchSection(page, n)));
  }
  return paras;
}

async function main() {
  const popular = await popularTitles();
  process.stderr.write(`popular: ${popular.length}\n`);
  const monthsOf = new Map(popular.map((p) => [p.title, p.months]));
  // 閲覧数の上位に入らない身近な題材（リンゴ・ゴリラ・富士山など）も、一覧に書いてあれば候補にする
  const targets = [...popular.map((p) => p.title), ...[...FAMOUS].filter((t) => !monthsOf.has(t))];
  process.stderr.write(`targets: ${targets.length}\n`);
  const all = new Map();
  for (let i = 0; i < targets.length; i += 20) {
    const batch = targets.slice(i, i + 20);
    for (const p of await fetchPages(batch)) {
      if (p.missing || !p.extract) continue;
      const prev = all.get(p.id);
      if (prev) prev.redirects.push(...p.redirects);
      else all.set(p.id, p);
    }
  }

  // 冒頭部分の HTML を先にまとめて取っておく（2本ずつ並行して。取ったものは tools/mined/wiki/parse/ に残る）
  const queue = [...all.values()].filter(
    (p) => !p.disambiguation && !skipTitle(p.title) && !NG.test(p.title) && !NG.test(p.extract) && coreTitle(p.title).length <= MAX_TITLE,
  );
  let fetched = 0;
  await Promise.all(
    Array.from({ length: 2 }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        await articleParas(p);
        if (++fetched % 100 === 0) process.stderr.write(`lead ${fetched}
`);
      }
    }),
  );

  const langs = await langCounts([...new Set([...all.values()].map((p) => p.qid).filter(Boolean))]);

  const out = [];
  const rejected = [];
  const skipped = { disambiguation: 0, title: 0, short: 0, ng: 0, long: 0, links: 0, minor: 0 };
  let done = 0;
  for (const p of all.values()) {
    if (++done % 100 === 0) process.stderr.write(`lead ${done}/${all.size}\n`);
    if (p.disambiguation) { skipped.disambiguation++; rejected.push({ title: p.title, why: "disambiguation", redirects: p.redirects.slice(0, 5) }); continue; }
    if (skipTitle(p.title)) { skipped.title++; continue; }
    if (NG.test(p.title) || NG.test(p.extract)) {
      skipped.ng++;
      rejected.push({ title: p.title, why: "ng", word: (p.title.match(NG) ?? p.extract.match(NG))[0] });
      continue;
    }
    const title = p.title;
    if (coreTitle(title).length > MAX_TITLE) { skipped.long++; continue; }
    const paras = await articleParas(p);
    if (!paras) { skipped.short++; rejected.push({ title: p.title, why: "math" }); continue; }
    const { text, links } = buildArticle(p, paras);
    if (text.length < MIN_CHARS) { skipped.short++; continue; }
    if (TEXT_NG.test(text)) {
      skipped.ng++;
      rejected.push({ title, why: "ng", word: text.match(TEXT_NG)[0] });
      continue;
    }
    if (links.length < MIN_LINKS) {
      skipped.links++;
      // 調べる用: WIKI_ALL=1 のときは、リンクが足りずに外した記事も書き出す
      rejected.push({ title, links: links.length, total: paras.reduce((n, x) => n + x.links.length, 0), chars: text.length });
      continue;
    }
    const aliases = [...new Set(p.redirects.filter((r) => !/[:/]|log\d/.test(r) && r.length <= 30).map((r) => r.trim()))]
      .filter((r) => r !== title)
      .sort((a, b) => a.length - b.length)
      // 答えの照合に使う別名は、短いものから20個まで（データを小さくするため）
      .slice(0, 20);
    const a = {
      id: p.id,
      title,
      text,
      links,
      reading: readingOf(text),
      aliases,
      months: monthsOf.get(title) ?? Math.max(0, ...p.redirects.map((r) => monthsOf.get(r) ?? 0)),
      langs: langs.get(p.qid) ?? 0,
      person: isPerson(title, text),
    };
    // 一覧には転送元の名前（「ワンピース」など）で書いてあってもよい
    const famous = FAMOUS.has(title) || p.redirects.some((r) => FAMOUS.has(r));
    if (process.env.WIKI_ALL !== "1" && !famous) { skipped.minor++; continue; }
    out.push(a);
  }
  out.sort((a, b) => b.months - a.months || a.id - b.id);
  // ゲームで使わない目安（months, langs）は、確認用（WIKI_ALL=1）のときだけ残す。person は人物の記事だけに付ける
  const final =
    process.env.WIKI_ALL === "1" ? out : out.map(({ months, langs, person, ...rest }) => (person ? { ...rest, person } : rest));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(final, null, 0).replace(/\},\{"id"/g, '},\n{"id"') + "\n");
  if (process.env.WIKI_ALL === "1") fs.writeFileSync(OUT.replace(/\.json$/, "") + ".rejected.json", JSON.stringify(rejected, null, 1));
  process.stderr.write(`wrote ${out.length} articles (skipped ${JSON.stringify(skipped)}) to ${OUT}\n`);
}

export { parseLead, buildArticle };

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
