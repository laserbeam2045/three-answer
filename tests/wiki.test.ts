import { describe, expect, it } from "vitest";
import { applyAction, createRoom, tick } from "@/lib/engine";
import { redact } from "@/lib/redact";
import { publicIdOf } from "@/lib/publicId";
import { allSets, getSet } from "@/lib/sets";
import { WIKI_GUESS_SECONDS, WIKI_MAX_REVEALS, wikiGuesserPoints } from "@/lib/wiki/constants";
import { isWikiCorrect, wikiTokens } from "@/lib/wiki/text";
import { wikiTotalTurns } from "@/lib/wiki/engine";
import type { PresenceMap, WikiArticle } from "@/lib/types";

const HOST = "host-token-1";

/** text の中の語の位置をリンクにする */
function article(id: number, title: string, text: string, linkWords: string[], extra: Partial<WikiArticle> = {}): WikiArticle {
  const links: [number, number][] = [];
  let from = 0;
  for (const w of linkWords) {
    const s = text.indexOf(w, from);
    if (s < 0) throw new Error(w);
    links.push([s, s + w.length]);
    from = s + w.length;
  }
  return { id, title, text, links, reading: null, aliases: [], ...extra };
}

const TOKYO_TOWER = article(
  1,
  "東京タワー",
  "東京タワー（とうきょうタワー、英: Tokyo Tower）は、東京都港区芝公園にある総合電波塔。高さは333メートル。",
  ["東京都", "港区", "芝公園", "総合電波塔", "メートル"],
  { reading: "とうきょうタワー", aliases: ["日本電波塔"] }
);
const NOBUNAGA = article(
  2,
  "織田信長",
  "織田 信長（おだ のぶなが）は、日本の戦国時代から安土桃山時代にかけての武将・大名。",
  ["日本", "戦国時代", "安土桃山時代", "武将", "大名"],
  { reading: "おだ のぶなが" }
);
const ONE_PIECE = article(3, "ONE PIECE", "『ONE PIECE』は、尾田栄一郎による日本の少年漫画作品。", ["尾田栄一郎", "日本", "少年漫画"], {
  reading: "ワンピース",
});
const ARASHI = article(4, "嵐 (グループ)", "嵐は、日本の5人組男性アイドルグループ。", ["日本", "アイドル"], { reading: "あらし" });
const pool = [TOKYO_TOWER, NOBUNAGA, ONE_PIECE, ARASHI];

const presenceFor = (tokens: string[], now: number): PresenceMap =>
  Object.fromEntries(tokens.map((t) => [t, { lastSeen: now, visible: true }]));

function room(players: string[], articles: WikiArticle[] = pool) {
  const s = createRoom("rm", HOST, "ホスト", 0);
  const all = [HOST, ...players];
  const run = (token: string, action: Parameters<typeof applyAction>[2], now: number) =>
    applyAction(s, token, action, presenceFor(all, now), now, getSet, allSets, undefined, undefined, undefined, articles);
  run(HOST, { type: "setMode", mode: "wiki" }, 0);
  for (const p of players) {
    s.clients[p] = { name: p.toUpperCase() };
    run(p, { type: "wikiJoin" }, 0);
  }
  return { s, run, all };
}

describe("記事の文章の分け方と答えの照合", () => {
  it("句読点・リンクでない部分・リンクに分ける", () => {
    const tokens = wikiTokens(ARASHI);
    expect(tokens).toEqual([
      { k: "m", t: "嵐は" },
      { k: "p", t: "、" },
      { k: "l", i: 0, t: "日本" },
      { k: "m", t: "の5人組男性" },
      { k: "l", i: 1, t: "アイドル" },
      { k: "m", t: "グループ" },
      { k: "p", t: "。" },
    ]);
  });

  it("記事名・曖昧さ回避を外した名前・読み・別名で正解。表記ゆれは吸収する", () => {
    expect(isWikiCorrect(TOKYO_TOWER, "東京タワー")).toBe(true);
    expect(isWikiCorrect(TOKYO_TOWER, "とうきょうたわー")).toBe(true);
    expect(isWikiCorrect(TOKYO_TOWER, "日本電波塔")).toBe(true);
    expect(isWikiCorrect(TOKYO_TOWER, "スカイツリー")).toBe(false);
    expect(isWikiCorrect(NOBUNAGA, "織田 信長")).toBe(true);
    expect(isWikiCorrect(NOBUNAGA, "オダノブナガ")).toBe(true);
    expect(isWikiCorrect(ONE_PIECE, "one piece")).toBe(true);
    expect(isWikiCorrect(ONE_PIECE, "ワンピース")).toBe(true);
    expect(isWikiCorrect(ARASHI, "嵐")).toBe(true);
    expect(isWikiCorrect(ARASHI, "嵐（グループ）")).toBe(true);
    expect(isWikiCorrect(ARASHI, "")).toBe(false);
  });
});

describe("黒ひげWiki一発", () => {
  it("参加順に刺される側になり、刺す側はその次の人から順に公開する", () => {
    const { s, run } = room(["p1", "p2", "p3"], [TOKYO_TOWER, NOBUNAGA]);
    run(HOST, { type: "setWikiRounds", rounds: 2 }, 0);
    run(HOST, { type: "start" }, 0);
    expect(s.phase).toBe("question");
    expect(wikiTotalTurns(s)).toBe(6);
    expect(s.wikiRound!.guesser).toBe("p1");
    expect(s.wikiRound!.revealers).toEqual(["p2", "p3"]);
    expect(s.wikiRound!.step).toBe("reveal");
    // 番でない人・刺される側は公開できない
    expect(() => run("p3", { type: "wikiReveal", link: 0 }, 1)).toThrow();
    expect(() => run("p1", { type: "wikiReveal", link: 0 }, 1)).toThrow();
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    expect(s.wikiRound!.step).toBe("guess");
    // 刺される側が答える番には、公開できない
    expect(() => run("p3", { type: "wikiReveal", link: 1 }, 2)).toThrow();
    run("p1", { type: "wikiPass" }, 2);
    expect(s.wikiRound!.step).toBe("reveal");
    expect(s.wikiRound!.turn).toBe(1);
    // 同じリンクは公開できない
    expect(() => run("p3", { type: "wikiReveal", link: 0 }, 3)).toThrow();
    run("p3", { type: "wikiReveal", link: 1 }, 3);
    run("p1", { type: "wikiGuess", text: "ぜったいちがう" }, 4);
    expect(s.wikiRound!.turn).toBe(0);
    expect(s.wikiRound!.guesses.map((g) => g.correct)).toEqual([false, false]);
  });

  it("当てたら: 刺される側は 200 − 10 × 公開数、ドボンは0点、ほかの刺す側は公開数 × 10点", () => {
    // 3回公開するので、リンクが3個以上ある記事だけにする
    const { s, run } = room(["p1", "p2", "p3"], [TOKYO_TOWER, NOBUNAGA]);
    run(HOST, { type: "start" }, 0);
    const title = s.wikiArticle!.title;
    let now = 1;
    const reveal = (p: string) => run(p, { type: "wikiReveal", link: s.wikiRound!.revealed.length }, now++);
    reveal("p2");
    run("p1", { type: "wikiPass" }, now++);
    reveal("p3");
    run("p1", { type: "wikiPass" }, now++);
    reveal("p2");
    run("p1", { type: "wikiGuess", text: title }, now++);
    expect(s.phase).toBe("judging");
    const r = s.wikiResults!.at(-1)!;
    expect(r.status).toBe("correct");
    expect(r.dobon).toBe("p2");
    expect(r.points).toEqual({ p1: wikiGuesserPoints(3), p2: 0, p3: 10 });
    expect(wikiGuesserPoints(3)).toBe(170);
    expect(s.wikiScores).toEqual({ p1: 170, p2: 0, p3: 10 });
  });

  it("公開できるリンクが尽きたら逃げ切り: 刺される側は0点、刺す側は全員が公開数 × 10点", () => {
    const { s, run } = room(["p1", "p2"]);
    run(HOST, { type: "start" }, 0);
    const n = s.wikiArticle!.links.length;
    for (let i = 0; i < n; i++) {
      run("p2", { type: "wikiReveal", link: i }, i * 2 + 1);
      run("p1", { type: "wikiGuess", text: "はずれ" }, i * 2 + 2);
    }
    expect(s.phase).toBe("judging");
    const r = s.wikiResults!.at(-1)!;
    expect(r.status).toBe("missed");
    expect(r.points).toEqual({ p1: 0, p2: n * 10 });
    expect(n).toBeLessThan(WIKI_MAX_REVEALS);
  });

  it("時間切れ: 刺す側はランダムなリンクが自動で公開され、刺される側はパスになる", () => {
    const { s, run, all } = room(["p1", "p2"]);
    run(HOST, { type: "start" }, 0);
    const t1 = s.timer!.totalMs + 1;
    tick(s, presenceFor(all, t1), t1, getSet);
    expect(s.wikiRound!.revealed).toHaveLength(1);
    expect(s.wikiRound!.revealed[0]).toMatchObject({ by: "p2", auto: true });
    expect(s.wikiRound!.step).toBe("guess");
    const t2 = t1 + WIKI_GUESS_SECONDS * 1000 + 1;
    tick(s, presenceFor(all, t2), t2, getSet);
    expect(s.wikiRound!.guesses).toEqual([{ text: "", correct: false, pass: true, at: 1 }]);
    expect(s.wikiRound!.step).toBe("reveal");
  });

  it("刺される側と観戦者には、公開されたリンク以外の文字も記事名も送らない。刺す側には全文", () => {
    const { s, run, all } = room(["p1", "p2"]);
    run(HOST, { type: "start" }, 0);
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    const a = s.wikiArticle!;
    const opened = a.text.slice(...a.links[0]);
    const view = (t: string) => redact(s, presenceFor(all, 2), t, 2, getSet, allSets, false);
    for (const t of ["p1", HOST]) {
      const v = view(t);
      const json = JSON.stringify(v);
      expect(json).not.toContain(a.title);
      // ほかの人のトークンも送らない
      for (const other of ["p1", "p2"].filter((x) => x !== t)) expect(json).not.toContain(`"${other}"`);
      const tokens = v.wiki.round!.tokens;
      expect(tokens.filter((tk) => tk.k !== "p" && tk.t !== undefined).map((tk) => tk.t)).toEqual([opened]);
      expect(v.wiki.round!.seeAll).toBe(false);
    }
    const r = view("p2").wiki.round!;
    expect(r.seeAll).toBe(true);
    expect(r.tokens.map((tk) => tk.t).join("")).toBe(a.text);
    expect(view("p1").wiki.round!.guesserId).toBe(publicIdOf("p1"));
  });

  it("全員が設定した回数ずつ刺される側になったら結果。順位は合計点の高い順", () => {
    const { s, run } = room(["p1", "p2"]);
    run(HOST, { type: "start" }, 0);
    let now = 1;
    for (let k = 0; k < 2; k++) {
      const r = s.wikiRound!;
      run(r.revealers[0], { type: "wikiReveal", link: 0 }, now++);
      run(r.guesser, { type: "wikiGuess", text: s.wikiArticle!.title }, now++);
      run(HOST, { type: "next" }, now++);
    }
    expect(s.phase).toBe("results");
    expect(s.wikiScores).toEqual({ p1: 190, p2: 190 });
    const rec = s.gameRecords.at(-1)!;
    expect(rec.mode).toBe("wiki");
    expect(rec.ranking).toHaveLength(2);
    // 同じゲームで同じ記事は出さない
    expect(new Set(s.wikiUsedIds).size).toBe(2);
    const v = redact(s, presenceFor([HOST, "p1", "p2"], now), "p1", now, getSet, allSets, false);
    expect(v.wiki.ranking!.map((r) => r.rank)).toEqual([1, 1]);
    expect(v.wiki.history).toHaveLength(2);
    run("p1", { type: "backToLobby" }, now);
    expect(s.phase).toBe("lobby");
  });

  it("刺される側が抜けたらその回は中止。2人より少なくなったらゲームを終える", () => {
    const { s, run } = room(["p1", "p2", "p3"]);
    run(HOST, { type: "start" }, 0);
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    run("p1", { type: "wikiLeave" }, 2);
    expect(s.phase).toBe("judging");
    expect(s.wikiResults!.at(-1)!.status).toBe("cancelled");
    run(HOST, { type: "next" }, 3);
    expect(s.wikiRound!.guesser).toBe("p2");
    expect(s.wikiRound!.revealers).toEqual(["p3"]);
    // 公開する番の人が抜けても進む
    run("p3", { type: "wikiReveal", link: 0 }, 4);
    run("p2", { type: "wikiGuess", text: s.wikiArticle!.title }, 5);
    run("p3", { type: "wikiLeave" }, 6);
    expect(s.phase).toBe("results");
  });

  it("途中参加: その回から刺す側に加わり、刺される側の番も設定した回数ぶん回ってくる", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...TOKYO_TOWER, id: 100 + i }));
    const { s, run } = room(["p1", "p2"], many);
    run(HOST, { type: "setWikiRounds", rounds: 2 }, 0);
    run(HOST, { type: "start" }, 0);
    expect(wikiTotalTurns(s)).toBe(4);
    s.clients.p9 = { name: "P9" };
    run("p9", { type: "wikiJoin" }, 1);
    expect(s.wikiPlayers).toEqual(["p1", "p2", "p9"]);
    expect(s.wikiRound!.revealers).toEqual(["p2", "p9"]);
    expect(s.wikiScores!.p9).toBe(0);
    expect(wikiTotalTurns(s)).toBe(6);
    // 刺される側は、回数の少ない人から参加順に回る
    const guessers: string[] = [];
    let now = 2;
    while (s.phase !== "results") {
      const r = s.wikiRound!;
      guessers.push(r.guesser);
      run(r.revealers[r.turn], { type: "wikiReveal", link: 0 }, now++);
      run(r.guesser, { type: "wikiGuess", text: s.wikiArticle!.title }, now++);
      run(HOST, { type: "next" }, now++);
    }
    expect(guessers).toEqual(["p1", "p2", "p9", "p1", "p2", "p9"]);
  });

  it("途中で抜けて戻った人は、それまでの点と回数を引き継ぐ", () => {
    const { s, run } = room(["p1", "p2", "p3"]);
    run(HOST, { type: "start" }, 0);
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    run("p1", { type: "wikiGuess", text: s.wikiArticle!.title }, 2);
    expect(s.wikiScores!.p1).toBe(190);
    run("p1", { type: "wikiLeave" }, 3);
    run("p1", { type: "wikiJoin" }, 4);
    expect(s.wikiScores!.p1).toBe(190);
    expect(s.wikiTurns!.p1).toBe(1);
  });

  it("いなくなった（15秒ポーリングが無い）参加者は外れる", () => {
    const { s, run } = room(["p1", "p2", "p3"]);
    run(HOST, { type: "start" }, 0);
    const now = 20_000;
    tick(s, { ...presenceFor([HOST, "p1", "p2"], now), p3: { lastSeen: 0, visible: true } }, now, getSet);
    expect(s.wikiPlayers).toEqual(["p1", "p2"]);
    expect(s.wikiRound!.revealers).toEqual(["p2"]);
  });
});
