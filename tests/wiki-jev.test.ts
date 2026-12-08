import { describe, expect, it, vi } from "vitest";
import { judgeWikiWithJev } from "@/lib/wiki/jev";

const AICHI = { title: "愛知県", reading: "あいちけん", aliases: [], text: "愛知県（あいちけん）は、日本の中部地方に位置する県。" };

/** Jev の応答を返す偽の fetch */
function fakeFetch(p: number, status = 200) {
  return vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    expect(Object.keys(body.questions)).toEqual(["same"]);
    expect(body.state).toContain("愛知県");
    return new Response(JSON.stringify({ answers: { same: { type: "noul", noul: p } } }), { status });
  }) as unknown as typeof fetch;
}

// 入力ごとにキャッシュされるので、テストごとに別の入力を使う
describe("judgeWikiWithJev", () => {
  it("同じものの別の書き方と判定されたら正解", async () => {
    expect(await judgeWikiWithJev(AICHI, "Aichi", { apiKey: "k", fetchImpl: fakeFetch(0.95) })).toBe(true);
  });

  it("迷っている判定（しきい値未満）は不正解", async () => {
    expect(await judgeWikiWithJev(AICHI, "名古屋", { apiKey: "k", fetchImpl: fakeFetch(0.5) })).toBe(false);
  });

  it("手元の照合で正解なら問い合わせない", async () => {
    const f = fakeFetch(0);
    expect(await judgeWikiWithJev(AICHI, "愛知", { apiKey: "k", fetchImpl: f })).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("APIキーが無い・通信に失敗したときは不正解。失敗は覚えず、次はまた問い合わせる", async () => {
    const f = fakeFetch(0.99);
    expect(await judgeWikiWithJev(AICHI, "あいちのけん", { apiKey: "", fetchImpl: f })).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(await judgeWikiWithJev(AICHI, "あいちのけん", { apiKey: "k", fetchImpl: fakeFetch(0.99, 500) })).toBe(false);
    expect(await judgeWikiWithJev(AICHI, "あいちのけん", { apiKey: "k", fetchImpl: f })).toBe(true);
  });

  it("同じ記事・同じ入力は2回目から問い合わせない", async () => {
    const f = fakeFetch(0.9);
    expect(await judgeWikiWithJev(AICHI, "AICHI PREF", { apiKey: "k", fetchImpl: f })).toBe(true);
    expect(await judgeWikiWithJev(AICHI, "ａｉｃｈｉ ｐｒｅｆ", { apiKey: "k", fetchImpl: f })).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
