import { describe, expect, it } from "vitest";
import { applyAction, createRoom, tick } from "@/lib/engine";
import { redact } from "@/lib/redact";
import { allSets, getSet } from "@/lib/sets";
import { shiriDrawer, shiriSubmit } from "@/lib/shiri/engine";
import { firstKana, lastKana, shiriLinked, shiriResultText, shiriWordError } from "@/lib/shiri/constants";
import type { PresenceMap } from "@/lib/types";

const HOST = "host-token-1";
const A = "player-token-a";
const B = "player-token-b";
const C = "player-token-c";

const presenceFor = (tokens: string[], now: number): PresenceMap =>
  Object.fromEntries(tokens.map((t) => [t, { lastSeen: now, visible: true }]));

function game(players: string[], laps = 1) {
  const s = createRoom("rm", HOST, "ホスト", 0);
  const all = [HOST, ...players];
  const run = (token: string, action: Parameters<typeof applyAction>[2], now = 1000) =>
    applyAction(s, token, action, presenceFor(all, now), now, getSet, allSets);
  s.clients[A] = { name: "あい" };
  s.clients[B] = { name: "びー" };
  s.clients[C] = { name: "しー" };
  run(HOST, { type: "setMode", mode: "shiri" });
  run(HOST, { type: "setShiriLaps", laps });
  for (const p of players) run(p, { type: "shiriJoin" });
  run(HOST, { type: "start" });
  return { s, run, all };
}

describe("しりとりの文字", () => {
  it("最後の文字は、伸ばす音の前の文字・小さい文字は大きくする", () => {
    expect(lastKana("しりとり")).toBe("り");
    expect(lastKana("コーヒー")).toBe("ひ");
    expect(lastKana("きしゃ")).toBe("や");
    expect(firstKana("リンゴ")).toBe("り");
  });

  it("濁点・半濁点の違いはつながったとみなす", () => {
    expect(shiriLinked("しりとり", "りんご")).toBe(true);
    expect(shiriLinked("りんご", "ゴリラ")).toBe(true);
    expect(shiriLinked("ぶた", "だんご")).toBe(true);
    expect(shiriLinked("かば", "はと")).toBe(true);
    expect(shiriLinked("ねこ", "いぬ")).toBe(false);
  });

  it("使えない言葉", () => {
    expect(shiriWordError("りんご")).toBeNull();
    expect(shiriWordError(" リンゴ ")).toBeNull();
    expect(shiriWordError("みかん")).toContain("ん");
    expect(shiriWordError("林檎")).toContain("ひらがな");
    expect(shiriWordError("り")).toContain("2文字");
    expect(shiriWordError("")).toContain("入力");
  });

  it("結果の文", () => {
    expect(shiriResultText({ score: 3, total: 3 })).toBe("全部つながった！（3）");
    expect(shiriResultText({ score: 2, total: 5 })).toBe("2 / 5 つながった");
  });
});

describe("絵しりとりの進行", () => {
  it("順番に描き、全員描いたら答え合わせ。言葉は結果まで見せない", () => {
    const { s, all } = game([A, B]);
    expect(s.phase).toBe("question");
    expect(s.shiriGame!.totalTurns).toBe(2);
    const first = shiriDrawer(s)!;
    const second = first === A ? B : A;
    shiriSubmit(s, first, 0, "りんご", "りんご", 2000);
    expect(shiriDrawer(s)).toBe(second);

    const viewDuring = redact(s, presenceFor(all, 2500), second, 2500, getSet, allSets, false);
    expect(JSON.stringify(viewDuring)).not.toContain("りんご");
    expect(viewDuring.shiri.drawer?.isYou).toBe(true);
    expect(viewDuring.shiri.pictures).toBe(1);

    expect(() => shiriSubmit(s, first, 1, "ごりら", null, 3000)).toThrow("あなたの番ではありません");
    shiriSubmit(s, second, 1, "ねこ", null, 3000);
    expect(s.phase).toBe("results");

    const view = redact(s, presenceFor(all, 4000), A, 4000, getSet, allSets, false);
    expect(view.shiri.chain!.map((c) => [c.word, c.linked])).toEqual([
      ["りんご", true],
      ["ねこ", false],
    ]);
    expect(view.shiri.score).toEqual({ linked: 1, links: 2 });
    expect(s.gameRecords.at(-1)).toMatchObject({ mode: "shiri", score: 1, total: 2 });
  });

  it("時間切れの手番は飛ばし、その前の言葉とつなぐ", () => {
    const { s, all } = game([A, B, C]);
    const d0 = shiriDrawer(s)!;
    shiriSubmit(s, d0, 0, "りす", null, 2000);
    // 2人目は時間切れ（1手90秒）
    const late = 2000 + 90_000 + 1;
    tick(s, presenceFor(all, late), late, getSet);
    expect(s.shiriGame!.turns[1].word).toBeNull();
    const d2 = shiriDrawer(s)!;
    shiriSubmit(s, d2, 2, "すいか", null, late + 1000);
    expect(s.phase).toBe("results");
    const view = redact(s, presenceFor(all, late + 2000), A, late + 2000, getSet, allSets, false);
    expect(view.shiri.chain!.map((c) => c.linked)).toEqual([true, null, true]);
    expect(view.shiri.score).toEqual({ linked: 2, links: 2 });
  });

  it("描く番の人がパスしたら次の人へ。二重に押しても2つ飛ばない", () => {
    const { s, run } = game([A, B, C]);
    const d0 = shiriDrawer(s)!;
    run(d0, { type: "shiriPass", turn: 0 }, 2000);
    expect(s.shiriGame!.turns).toHaveLength(1);
    expect(() => run(d0, { type: "shiriPass", turn: 0 }, 2100)).toThrow();
    expect(shiriDrawer(s)).not.toBe(d0);
  });

  it("描く番の人が抜けたら、その手番を飛ばして次の人へ。2人未満になったら答え合わせ", () => {
    const { s, run } = game([A, B, C], 2);
    expect(s.shiriGame!.totalTurns).toBe(6);
    const order = [...s.shiriGame!.order];
    const d0 = order[0];
    shiriSubmit(s, d0, 0, "りす", null, 2000);
    const d1 = order[1];
    run(d1, { type: "shiriLeave" }, 2500);
    expect(s.shiriGame!.turns[1]).toMatchObject({ drawer: d1, word: null });
    expect(shiriDrawer(s)).toBe(order[2]);
    run(order[2], { type: "shiriLeave" }, 2600);
    expect(s.phase).toBe("results");
  });

  it("2人そろわないと始められない", () => {
    expect(() => game([A])).toThrow("2人以上");
  });
});
