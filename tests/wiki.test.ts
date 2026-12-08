import { describe, expect, it } from "vitest";
import { applyAction, createRoom, tick } from "@/lib/engine";
import { redact } from "@/lib/redact";
import { publicIdOf } from "@/lib/publicId";
import { allSets, getSet } from "@/lib/sets";
import {
  WIKI_GUESS_SECONDS,
  WIKI_MAX_REVEALS,
  WIKI_MISSED_EXTRA,
  wikiGuesserPoints,
  wikiRevealerPoints,
  wikiRevealValue,
} from "@/lib/wiki/constants";
import { isWikiCorrect, wikiTokens } from "@/lib/wiki/text";
import { takeWikiStatsPending, wikiDifficultyModel, wikiTotalTurns } from "@/lib/wiki/engine";
import { parseWikiStats } from "@/lib/wiki/stats";
import type { PresenceMap, WikiArticle, WikiGuessHint, WikiStats } from "@/lib/types";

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

  it("外国の人名は、ふだん呼ぶ最後の部分だけでも正解", () => {
    const edison = { title: "トーマス・エジソン", reading: "", aliases: [], person: true };
    expect(isWikiCorrect(edison, "エジソン")).toBe(true);
    expect(isWikiCorrect(edison, "トーマス")).toBe(false);
    const beethoven = { title: "ルートヴィヒ・ヴァン・ベートーヴェン", reading: "", aliases: [], person: true };
    expect(isWikiCorrect(beethoven, "ベートーベン")).toBe(true);
    expect(isWikiCorrect({ title: "ジョン・F・ケネディ", reading: "", aliases: [], person: true }, "ケネディ")).toBe(true);
    // 人物でない記事は、最後の部分だけでは正解にしない
    expect(isWikiCorrect({ title: "サグラダ・ファミリア", reading: "", aliases: [] }, "ファミリア")).toBe(false);
    expect(isWikiCorrect({ title: "マリー・アントワネット", reading: "", aliases: [], person: true }, "アントワネット")).toBe(true);
  });

  it("県・市・シリーズなどを省いた呼び方、日本の人名の下の名前、漢数字、ヶ、長音のゆれも正解", () => {
    const aichi = { title: "愛知県", reading: "あいちけん", aliases: [] };
    expect(isWikiCorrect(aichi, "愛知")).toBe(true);
    expect(isWikiCorrect(aichi, "あいち")).toBe(true);
    expect(isWikiCorrect({ title: "東京都", reading: null, aliases: [] }, "東京")).toBe(true);
    expect(isWikiCorrect({ title: "仮面ライダーシリーズ", reading: "かめんライダーシリーズ", aliases: [] }, "仮面ライダー")).toBe(true);
    expect(isWikiCorrect({ title: "タイ王国", reading: "タイおうこく", aliases: [] }, "タイ")).toBe(true);
    expect(isWikiCorrect({ title: "富士山", reading: "ふじさん", aliases: [] }, "富士")).toBe(true);
    // 「山」「島」は読みで語尾と分かるときだけ。省くと1文字になるものは、読みも使わない
    expect(isWikiCorrect({ title: "函館山", reading: "はこだてやま", aliases: [] }, "函館")).toBe(false);
    expect(isWikiCorrect({ title: "桜島", reading: "さくらじま", aliases: [] }, "さくら")).toBe(false);
    expect(isWikiCorrect({ title: "東京駅", reading: "とうきょうえき", aliases: [] }, "東京")).toBe(false);
    const nobunaga = { ...NOBUNAGA, person: true };
    expect(isWikiCorrect(nobunaga, "信長")).toBe(true);
    expect(isWikiCorrect(nobunaga, "のぶなが")).toBe(true);
    expect(isWikiCorrect(nobunaga, "織田")).toBe(false);
    expect(isWikiCorrect({ title: "第二次世界大戦", reading: null, aliases: [] }, "第2次世界大戦")).toBe(true);
    expect(isWikiCorrect({ title: "関ヶ原の戦い", reading: null, aliases: [] }, "関ケ原の戦い")).toBe(true);
    expect(isWikiCorrect({ title: "関ヶ原の戦い", reading: null, aliases: [] }, "関が原の戦い")).toBe(true);
    expect(isWikiCorrect({ title: "パーソナルコンピュータ", reading: null, aliases: [] }, "パーソナルコンピューター")).toBe(true);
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

  it("当てたら: 刺される側は 200 − 10 × 公開数、刺す側は公開数 × 10点（ドボンはその半分）", () => {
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
    // p2 は2個公開してドボン → 2 × 10点の半分で10点。p3 は1個公開で10点
    expect(r.points).toEqual({ p1: wikiGuesserPoints(3), p2: 10, p3: 10 });
    expect(wikiGuesserPoints(3)).toBe(170);
    expect(s.wikiScores).toEqual({ p1: 170, p2: 10, p3: 10 });
    expect(wikiRevealerPoints(3, true)).toBe(15);
    expect(wikiRevealerPoints(1, true)).toBe(5);
    expect(wikiRevealerPoints(3, false)).toBe(30);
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
    run(HOST, { type: "setWikiRounds", rounds: 1 }, 0);
    run(HOST, { type: "start" }, 0);
    let now = 1;
    for (let k = 0; k < 2; k++) {
      const r = s.wikiRound!;
      run(r.revealers[0], { type: "wikiReveal", link: 0 }, now++);
      run(r.guesser, { type: "wikiGuess", text: s.wikiArticle!.title }, now++);
      run(HOST, { type: "next" }, now++);
    }
    expect(s.phase).toBe("results");
    // 1個目で当てた（190点）＋ 1個公開してドボン（10点の半分で5点）
    expect(s.wikiScores).toEqual({ p1: 195, p2: 195 });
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

describe("黒ひげWiki一発: 運の要素を減らす補正", () => {
  /** 記録（stats）を渡して遊ぶルーム */
  function roomWithStats(players: string[], articles: WikiArticle[], stats: WikiStats) {
    const s = createRoom("rm", HOST, "ホスト", 0);
    const all = [HOST, ...players];
    const run = (token: string, action: Parameters<typeof applyAction>[2], now: number) =>
      applyAction(s, token, action, presenceFor(all, now), now, getSet, allSets, undefined, undefined, undefined, articles, stats);
    run(HOST, { type: "setMode", mode: "wiki" }, 0);
    for (const p of players) {
      s.clients[p] = { name: p.toUpperCase() };
      run(p, { type: "wikiJoin" }, 0);
    }
    return { s, run };
  }

  it("刺される側になる回数の初期値は2回", () => {
    const { s } = room(["p1", "p2"]);
    expect(s.settings.wikiRounds).toBe(2);
  });

  it("サーバーが AI で正解と判定した答え（同じ出題・同じ入力）だけを正解にする", () => {
    const { s, all } = room(["p1", "p2"], [TOKYO_TOWER]);
    const run = (token: string, action: Parameters<typeof applyAction>[2], now: number, hint?: WikiGuessHint) =>
      applyAction(s, token, action, presenceFor(all, now), now, getSet, allSets, undefined, undefined, undefined, [TOKYO_TOWER], undefined, hint);
    run(HOST, { type: "start" }, 0);
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    // 入力が違うヒントは使わない
    run("p1", { type: "wikiGuess", text: "とうきょうのタワー" }, 2, { qIndex: s.qIndex, text: "電波塔" });
    expect(s.wikiRound!.guesses.at(-1)).toMatchObject({ correct: false });
    run("p2", { type: "wikiReveal", link: 1 }, 3);
    run("p1", { type: "wikiGuess", text: "とうきょうのタワー" }, 4, { qIndex: s.qIndex, text: "とうきょうのタワー" });
    const r = s.wikiResults!.at(-1)!;
    expect(r.status).toBe("correct");
    expect(s.wikiRound!.guesses.at(-1)).toMatchObject({ correct: true, ai: true });
  });

  it("はずれ1回ごとに、当てたときの点から10点引く（パスは引かない）", () => {
    const { s, run } = room(["p1", "p2"], [TOKYO_TOWER]);
    run(HOST, { type: "start" }, 0);
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    run("p1", { type: "wikiGuess", text: "スカイツリー" }, 2);
    run("p2", { type: "wikiReveal", link: 1 }, 3);
    run("p1", { type: "wikiPass" }, 4);
    run("p2", { type: "wikiReveal", link: 2 }, 5);
    run("p1", { type: "wikiGuess", text: "通天閣" }, 6);
    run("p2", { type: "wikiReveal", link: 3 }, 7);
    run("p1", { type: "wikiGuess", text: "東京タワー" }, 8);
    const r = s.wikiResults!.at(-1)!;
    expect(r.misses).toBe(2);
    // 4個目で正解: 200 − 40 = 160。はずれ2回で −20
    expect(r.points.p1).toBe(140);
    expect(wikiGuesserPoints(4, 2)).toBe(140);
  });

  it("難しさの補正: 平均より早く当てるほど高く、刺す側の1個あたりの点は難しいほど低い", () => {
    // 平均20個目で当てられる難しい記事を5個目で当てた → 200 − 10 × (5 − 8) = 230
    expect(wikiGuesserPoints(5, 0, { expected: 20, baseline: 12 })).toBe(230);
    // 平均4個目の簡単な記事を5個目で当てた → 200 − 10 × (5 + 8) = 70
    expect(wikiGuesserPoints(5, 0, { expected: 4, baseline: 12 })).toBe(70);
    // 上限300点・下限10点
    expect(wikiGuesserPoints(1, 0, { expected: 30, baseline: 5 })).toBe(300);
    expect(wikiGuesserPoints(30, 3, { expected: 4, baseline: 12 })).toBe(10);
    // 記録が無いときは補正なし
    expect(wikiGuesserPoints(3)).toBe(170);
    expect(wikiRevealValue()).toBe(10);
    expect(wikiRevealValue({ expected: 20, baseline: 12 })).toBe(6);
    expect(wikiRevealValue({ expected: 4, baseline: 12 })).toBe(20);
    expect(wikiRevealValue({ expected: 60, baseline: 12 })).toBe(5);
  });

  it("記録の少ない記事は、同じ種類の記事の平均に寄せて見込みを出す", () => {
    const person = { ...NOBUNAGA, person: true };
    const model = wikiDifficultyModel([TOKYO_TOWER, person, ONE_PIECE], {
      [TOKYO_TOWER.id]: { n: 7, sum: 140 }, // 平均20個目
    });
    // 全体の平均: (3 × 12 + 140) / (3 + 7) = 17.6
    expect(model.baseline).toBeCloseTo(17.6);
    // 東京タワーは記録が多いので、ほぼ自分の平均（20）に近い
    expect(model.expected(TOKYO_TOWER)).toBeGreaterThan(19);
    // 記録の無い記事は、同じ種類（人物以外）の平均に寄る。人物の記事は全体の平均
    expect(model.expected(ONE_PIECE)).toBeCloseTo((3 * 17.6 + 140) / 10);
    expect(model.expected(person)).toBeCloseTo(17.6);
  });

  it("出題のときに難しさを決めておき、その回の点に使う", () => {
    const { s, run } = roomWithStats(["p1", "p2"], [TOKYO_TOWER], { [TOKYO_TOWER.id]: { n: 7, sum: 140 } });
    run(HOST, { type: "start" }, 0);
    const round = s.wikiRound!;
    expect(round.expected).toBeGreaterThan(round.baseline!);
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    run("p1", { type: "wikiPass" }, 2);
    run("p2", { type: "wikiReveal", link: 1 }, 3);
    run("p1", { type: "wikiGuess", text: "東京タワー" }, 4);
    const r = s.wikiResults!.at(-1)!;
    const d = { expected: round.expected!, baseline: round.baseline! };
    expect(r.points.p1).toBe(wikiGuesserPoints(2, 0, d));
    expect(r.points.p1).toBeGreaterThan(wikiGuesserPoints(2));
    // 刺す側の p2 はドボン: 2個 × 1個あたりの点 の半分
    expect(r.points.p2).toBe(Math.floor((2 * wikiRevealValue(d)) / 2));
    // 画面に出す値と、点の計算に使った値が同じ
    const v = redact(s, presenceFor([HOST, "p1", "p2"], 5), "p1", 5, getSet, allSets, false);
    expect(v.wiki.judged!.expected).toBe(round.expected);
    expect(v.wiki.judged!.revealValue).toBe(wikiRevealValue(d));
  });

  it("記録が十分にあって簡単すぎる・難しすぎる記事は出さない", () => {
    for (let k = 0; k < 10; k++) {
      const { s, run } = roomWithStats(["p1", "p2"], [TOKYO_TOWER, NOBUNAGA, ONE_PIECE], {
        [TOKYO_TOWER.id]: { n: 20, sum: 20 }, // 平均1個目（簡単すぎる）
        [ONE_PIECE.id]: { n: 20, sum: 20 * 35 }, // 当てられないことがほとんど（難しすぎる）
      });
      run(HOST, { type: "start" }, 0);
      expect(s.wikiArticle!.id).toBe(NOBUNAGA.id);
    }
  });

  it("1ゲームの中で、人物とそれ以外の記事が偏らないように選ぶ", () => {
    const people = [1, 2, 3, 4].map((i) => ({ ...NOBUNAGA, id: 100 + i, person: true }));
    const others = [1, 2, 3, 4].map((i) => ({ ...TOKYO_TOWER, id: 200 + i }));
    const { s, run } = room(["p1", "p2"], [...people, ...others]);
    run(HOST, { type: "start" }, 0);
    let now = 1;
    for (let k = 0; k < 3; k++) {
      const r = s.wikiRound!;
      run(r.revealers[0], { type: "wikiReveal", link: 0 }, now++);
      run(r.guesser, { type: "wikiGuess", text: s.wikiArticle!.title }, now++);
      run(HOST, { type: "next" }, now++);
    }
    const kinds = s.wikiUsedIds!.map((id) => (id < 200 ? "person" : "other"));
    expect(kinds).toHaveLength(4);
    expect(kinds.filter((k) => k === "person")).toHaveLength(2);
  });

  it("終わった回を、記事の難しさの記録として1回だけ取り出す（中止は除く。当てられなかった回は +5）", () => {
    const { s, run } = room(["p1", "p2"], [TOKYO_TOWER]);
    run(HOST, { type: "start" }, 0);
    expect(takeWikiStatsPending(s)).toEqual([]);
    run("p2", { type: "wikiReveal", link: 0 }, 1);
    run("p1", { type: "wikiPass" }, 2);
    run("p2", { type: "wikiReveal", link: 1 }, 3);
    run("p1", { type: "wikiGuess", text: "東京タワー" }, 4);
    expect(takeWikiStatsPending(s)).toEqual([{ id: TOKYO_TOWER.id, value: 2 }]);
    expect(takeWikiStatsPending(s)).toEqual([]);
    // 当てられなかった回（リンクが尽きた）
    const b = room(["p1", "p2"], [ARASHI]);
    b.run(HOST, { type: "start" }, 0);
    b.run("p2", { type: "wikiReveal", link: 0 }, 1);
    b.run("p1", { type: "wikiPass" }, 2);
    b.run("p2", { type: "wikiReveal", link: 1 }, 3);
    b.run("p1", { type: "wikiPass" }, 4);
    expect(b.s.wikiResults!.at(-1)!.status).toBe("missed");
    expect(takeWikiStatsPending(b.s)).toEqual([{ id: ARASHI.id, value: 2 + WIKI_MISSED_EXTRA }]);
    // ロビーに戻ったら数え直す
    b.run(HOST, { type: "backToLobby" }, 5);
    expect(b.s.wikiStatsDone).toBe(0);
    expect(takeWikiStatsPending(b.s)).toEqual([]);
  });

  it("保存した記録（Redis のハッシュ）を読む", () => {
    expect(parseWikiStats({ "n:12": "3", "s:12": 40, "n:7": 1, "s:7": "9", other: 5 })).toEqual({
      12: { n: 3, sum: 40 },
      7: { n: 1, sum: 9 },
    });
    expect(parseWikiStats(null)).toEqual({});
  });
});
