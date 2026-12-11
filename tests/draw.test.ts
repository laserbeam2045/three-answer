import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { applyAction, createRoom, tick } from "@/lib/engine";
import { redact } from "@/lib/redact";
import { publicIdOf } from "@/lib/publicId";
import { allSets, getSet } from "@/lib/sets";
import { drawClear, drawCurrentPrompt, drawOrder, drawPromptToJudge, drawRanking } from "@/lib/draw/engine";
import { DRAW_PROMPTS } from "@/lib/draw/prompts";
import { drawWinnerText } from "@/lib/draw/constants";
import { guessDrawing, judgeDrawGuesses, matchesPromptLocally, parseImageDataUrl } from "@/lib/draw/ai";
import { normalizeAnswer } from "@/lib/bomber/match";
import type { PresenceMap } from "@/lib/types";

const HOST = "host-token-1";
const A = "player-token-a";
const B = "player-token-b";

const presenceFor = (tokens: string[], now: number): PresenceMap =>
  Object.fromEntries(tokens.map((t) => [t, { lastSeen: now, visible: true }]));

function race(players: string[]) {
  const s = createRoom("rm", HOST, "ホスト", 0);
  const all = [HOST, ...players];
  const run = (token: string, action: Parameters<typeof applyAction>[2], now = 1000) =>
    applyAction(s, token, action, presenceFor(all, now), now, getSet, allSets);
  s.clients[A] = { name: "あい" };
  s.clients[B] = { name: "びー" };
  run(HOST, { type: "setMode", mode: "draw" });
  for (const p of players) run(p, { type: "drawJoin" });
  run(HOST, { type: "start" });
  return { s, run, all };
}

describe("お題", () => {
  it("ちがうお題どうしで、表示・別の書き方が同じ読みにならない", () => {
    const owner = new Map<string, string>();
    for (const p of DRAW_PROMPTS) {
      for (const f of new Set([p.display, ...(p.accept ?? [])].map(normalizeAnswer))) {
        expect(owner.get(f) ?? p.display, `「${f}」が重なっている`).toBe(p.display);
        owner.set(f, p.display);
      }
    }
    expect(DRAW_PROMPTS.length).toBeGreaterThanOrEqual(300);
  });

  it("まだ出ていないお題から出し、出たお題は古い順にあとへ回す", () => {
    const order = drawOrder([5, 3, 9999], Math.random);
    expect(order).toHaveLength(DRAW_PROMPTS.length);
    expect(new Set(order).size).toBe(DRAW_PROMPTS.length);
    expect(order.slice(-2)).toEqual([5, 3]);
  });

  it("前のレースで出たお題は、次のレースの最初には出ない", () => {
    const { s, run, all } = race([A]);
    const firstOrder = s.drawRace!.order;
    drawClear(s, A, 0, 2000);
    drawClear(s, A, 1, 3000);
    const end = 1000 + 180_000;
    tick(s, presenceFor(all, end), end, getSet);
    expect(s.drawSeenIds).toEqual(firstOrder.slice(0, 3));
    run(A, { type: "backToLobby" }, end + 10);
    run(HOST, { type: "start" }, end + 20);
    expect(s.drawRace!.order.slice(0, DRAW_PROMPTS.length - 3)).not.toContain(firstOrder[0]);
    expect(s.drawRace!.order.slice(-3)).toEqual(firstOrder.slice(0, 3));
  });

  it("表示が重ならず、別の書き方も手元の照合で一致する", () => {
    const displays = DRAW_PROMPTS.map((p) => normalizeAnswer(p.display));
    expect(new Set(displays).size).toBe(displays.length);
    expect(DRAW_PROMPTS.length).toBeGreaterThanOrEqual(120);
    const cat = DRAW_PROMPTS.find((p) => p.display === "ねこ")!;
    expect(matchesPromptLocally(cat, "猫")).toBe(true);
    expect(matchesPromptLocally(cat, "ネコ")).toBe(true);
    expect(matchesPromptLocally(cat, "猫の絵")).toBe(true);
    expect(matchesPromptLocally(cat, "いぬ")).toBe(false);
  });
});

describe("お絵描きレースの進み方", () => {
  it("開始すると全員に同じ順番のお題が出て、当たり・パスで次へ進む", () => {
    const { s, run } = race([A, B]);
    expect(s.phase).toBe("question");
    expect(drawCurrentPrompt(s, A)?.id).toBe(drawCurrentPrompt(s, B)?.id);
    const first = drawCurrentPrompt(s, A)!;
    drawClear(s, A, 0, 2000);
    expect(s.drawRace!.progress[A]).toMatchObject({ index: 1, cleared: 1, lastClearAt: 2000 });
    run(B, { type: "drawPass", index: 0 });
    // 二重に押しても2つは飛ばない
    expect(() => run(B, { type: "drawPass", index: 0 })).toThrow();
    expect(s.drawRace!.progress[B]).toMatchObject({ index: 1, cleared: 0, passes: 1 });
    expect(drawCurrentPrompt(s, B)?.id).not.toBe(first.id);
    // 古いお題の位置での判定は受け付けない
    expect(() => drawPromptToJudge(s, A, 0, 2500)).toThrow();
    expect(drawPromptToJudge(s, A, 1, 2500).id).toBe(drawCurrentPrompt(s, A)!.id);
  });

  it("制限時間が来たら結果になり、当ててもらえた数・早さの順に並ぶ", () => {
    const { s, all } = race([A, B]);
    drawClear(s, A, 0, 5000);
    drawClear(s, B, 0, 3000);
    drawClear(s, B, 1, 4000);
    drawClear(s, A, 1, 4500);
    const end = 1000 + 180_000;
    expect(() => drawClear(s, A, 2, end)).toThrow();
    tick(s, presenceFor(all, end), end, getSet);
    expect(s.phase).toBe("results");
    expect(drawRanking(s).map((r) => [r.token, r.cleared, r.rank])).toEqual([
      [B, 2, 1],
      [A, 2, 2],
    ]);
    expect(s.gameRecords.at(-1)).toMatchObject({ mode: "draw", score: 2, ranking: [{ name: "びー", score: 2, rank: 1 }, { name: "あい", score: 2, rank: 2 }] });
    expect(drawWinnerText(s.gameRecords.at(-1)!)).toBe("優勝 びー（2枚）");
  });

  it("途中参加は最初のお題から。1枚も描けずに抜けた人は順位から外れ、全員抜けたらロビーへ", () => {
    const { s, run } = race([A]);
    run(B, { type: "drawJoin" });
    expect(s.drawRace!.progress[B]).toMatchObject({ index: 0, cleared: 0 });
    run(B, { type: "drawLeave" });
    expect(s.drawRace!.progress[B]).toBeUndefined();
    run(A, { type: "drawLeave" });
    expect(s.phase).toBe("lobby");
  });

  it("画面には自分の今のお題だけを返し、ほかの人の進み具合は数だけ", () => {
    const { s, all } = race([A, B]);
    drawClear(s, A, 0, 2000);
    const now = 2100;
    const va = redact(s, presenceFor(all, now), A, now, getSet, allSets, false).draw;
    const vb = redact(s, presenceFor(all, now), B, now, getSet, allSets, false).draw;
    const vh = redact(s, presenceFor(all, now), HOST, now, getSet, allSets, false).draw;
    expect(va.mine).toMatchObject({ index: 1, cleared: 1, prompt: drawCurrentPrompt(s, A)!.display });
    expect(vb.mine).toMatchObject({ index: 0, cleared: 0 });
    expect(vh.mine).toBeNull();
    expect(vh.players.map((p) => [p.id, p.cleared])).toEqual([
      [publicIdOf(A), 1],
      [publicIdOf(B), 0],
    ]);
    expect(JSON.stringify(vh)).not.toContain(A);
    expect(va.game).toBe(1);
  });
});

/** Jev の応答を返す偽の fetch */
function fakeJev(answers: Record<string, number>) {
  return vi.fn(async () => new Response(JSON.stringify({ answers: Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, { noul: v }])) }))) as unknown as typeof fetch;
}

describe("AI の答えの判定", () => {
  const cat = DRAW_PROMPTS.find((p) => p.display === "ねこ")!;

  it("手元の照合で一致すれば Jev に聞かない", async () => {
    const f = fakeJev({});
    expect(await judgeDrawGuesses(cat, ["いぬ", "ネコ"], { apiKey: "k", fetchImpl: f })).toEqual({ correct: true, guess: "ネコ", ai: false });
    expect(f).not.toHaveBeenCalled();
  });

  it("言い換え（子猫など）は Jev が同じと判定したら正解", async () => {
    const f = fakeJev({ g0: 0.1, g1: 0.92 });
    expect(await judgeDrawGuesses(cat, ["トラ", "子猫"], { apiKey: "k", fetchImpl: f })).toEqual({ correct: true, guess: "子猫", ai: true });
    // 2回目は覚えた結果を使う
    const g = fakeJev({});
    expect(await judgeDrawGuesses(cat, ["子猫"], { apiKey: "k", fetchImpl: g })).toMatchObject({ correct: true });
    expect(g).not.toHaveBeenCalled();
  });

  it("Jev に聞けないときは不正解", async () => {
    expect(await judgeDrawGuesses(cat, ["こねこちゃん"], { apiKey: "" })).toEqual({ correct: false, guess: null, ai: false });
  });
});

describe("Claude に絵を見せる", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";

  it("絵の形式を確かめる", () => {
    expect(parseImageDataUrl(png)).toEqual({ mediaType: "image/png", data: "iVBORw0KGgo=" });
    expect(parseImageDataUrl("data:text/html;base64,AAAA")).toBeNull();
    expect(parseImageDataUrl("https://example.com/a.png")).toBeNull();
  });

  it("答えを最大3つ受け取る。お題は教えない", async () => {
    const create = vi.fn(async (_req: unknown) => ({
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify({ has_text: false, guesses: ["ねこ", " 犬 ", "", "うさぎ", "くま"] }) }],
    }));
    const client = { messages: { create } } as unknown as Anthropic;
    expect(await guessDrawing(png, client)).toEqual({ guesses: ["ねこ", "犬", "うさぎ"], hasText: false });
    const req = create.mock.calls[0][0] as { model: string; messages: { content: { type: string; source?: { data: string } }[] }[] };
    expect(req.model).toBe("claude-haiku-5-5");
    expect(req.messages[0].content[0]).toMatchObject({ type: "image", source: { data: "iVBORw0KGgo=" } });
  });

  it("断られたときは答えなし", async () => {
    const client = { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } as unknown as Anthropic;
    expect(await guessDrawing(png, client)).toEqual({ guesses: [], hasText: false });
  });

  it("文字が書かれているかを受け取る（はっきり true のときだけ）", async () => {
    const reply = (body: unknown) =>
      ({ messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(body) }] }) } }) as unknown as Anthropic;
    expect(await guessDrawing(png, reply({ has_text: true, guesses: ["ねこ"] }))).toEqual({ guesses: ["ねこ"], hasText: true });
    expect(await guessDrawing(png, reply({ has_text: "yes", guesses: [] }))).toEqual({ guesses: [], hasText: false });
  });
});
