import { NextRequest, NextResponse } from "next/server";
import { EngineError, normalizeRoom, tick } from "@/lib/engine";
import { requireShiriTurn, shiriSubmit } from "@/lib/shiri/engine";
import { shiriWordError, SHIRI_LIVE_INTERVAL_MS } from "@/lib/shiri/constants";
import { DrawAiError, drawAiConfigured, guessDrawing, parseImageDataUrl } from "@/lib/draw/ai";
import { DRAW_IMAGE_MAX_CHARS } from "@/lib/draw/constants";
import { loadShiriLive, loadShiriPictures, saveShiriLive, saveShiriPicture } from "@/lib/draw/storage";
import { redact } from "@/lib/redact";
import { getStore, RoomNotFoundError } from "@/lib/store";
import { storeErrorResponse } from "../../storeError";
import { allSets, getSet } from "@/lib/sets";

export const runtime = "nodejs";
export const preferredRegion = "hnd1";
export const dynamic = "force-dynamic";

/** 描いている途中の絵を最後に受け取った時刻（同じインスタンスに来た分だけ。連打を防ぐ目安） */
const lastLiveAt = new Map<string, number>();

/**
 * 絵しりとり: 描く番の人が絵を送る。
 * - kind=live: 描いている途中の絵（指を離すたびに送る。ほかの人が見る）。body: { token, kind, turn, image（null = 何も描いていない） }
 * - kind=submit: 描き終えた絵と、描いたもの（言葉）。AI に文字が書かれていないかを確かめてから受け付け、次の人の番にする。
 *   body: { token, kind, turn, image, word }
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await ctx.params;
  let body: { token?: unknown; kind?: unknown; turn?: unknown; image?: unknown; word?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "不正なリクエストです" }, { status: 400 });
  }
  const token = typeof body.token === "string" ? body.token : "";
  const kind = body.kind === "live" || body.kind === "submit" ? body.kind : null;
  const turn = typeof body.turn === "number" && Number.isInteger(body.turn) ? body.turn : -1;
  const image = body.image === null ? null : typeof body.image === "string" ? body.image : undefined;
  if (!token || !kind || turn < 0 || image === undefined) return NextResponse.json({ error: "不正なリクエストです" }, { status: 400 });
  if (image !== null && (image.length > DRAW_IMAGE_MAX_CHARS || !parseImageDataUrl(image)))
    return NextResponse.json({ error: "絵の形式が正しくありません" }, { status: 400 });

  const now = Date.now();
  if (kind === "live") {
    const prev = lastLiveAt.get(token) ?? 0;
    if (now - prev < SHIRI_LIVE_INTERVAL_MS) return NextResponse.json({ error: "少し待ってから描いてください" }, { status: 429 });
    lastLiveAt.set(token, now);
    if (lastLiveAt.size > 5000) lastLiveAt.clear();
  } else {
    if (image === null) return NextResponse.json({ error: "絵を描いてください" }, { status: 400 });
    const err = typeof body.word === "string" ? shiriWordError(body.word) : "描いたものを入力してください";
    if (err) return NextResponse.json({ error: err }, { status: 400 });
  }

  const store = getStore();
  try {
    const { state: current, presence } = await store.touchAndLoad(roomId, token, true, now);
    if (!current) throw new RoomNotFoundError();
    normalizeRoom(current);
    if (current.mode !== "shiri") throw new EngineError("絵しりとりのモードではありません");
    requireShiriTurn(current, token, turn, now);
    const game = current.shiriGame!.game;

    if (kind === "live") {
      await saveShiriLive(roomId, game, { turn, image });
      return NextResponse.json({ ok: true });
    }

    // 文字で答えを伝える不正を防ぐため、AI に文字が書かれていないかを確かめる（ついでに何の絵に見えるかも聞いて、結果画面で見せる）。
    // AI が使えない・失敗したときは確かめずに受け付ける（ゲームを止めない）
    let guess: string | null = null;
    const fake = process.env.NODE_ENV !== "production" && process.env.DRAW_FAKE_AI === "1";
    if (fake) {
      if (process.env.DRAW_FAKE_AI_TEXT === "1") return NextResponse.json({ result: { text: true } });
      guess = "なにか";
    } else if (drawAiConfigured()) {
      try {
        const seen = await guessDrawing(image!);
        if (seen.hasText) return NextResponse.json({ result: { text: true } });
        guess = seen.guesses[0] ?? null;
      } catch (e) {
        if (!(e instanceof DrawAiError)) throw e;
      }
    }

    // 絵を先に保存してから手番を進める（次の人が前の絵を読みに来たときに、もう置いてあるように）
    await saveShiriPicture(roomId, game, { turn, image: image! });
    const word = body.word as string;
    const state = await store.mutate(roomId, (s) => {
      tick(s, presence, now, getSet);
      if (s.mode !== "shiri" || s.shiriGame?.game !== game) throw new EngineError("この手番はもう終わっています");
      shiriSubmit(s, token, turn, word, guess, now);
      tick(s, presence, now, getSet);
      return true;
    });
    await saveShiriLive(roomId, game, { turn: turn + 1, image: null });
    return NextResponse.json({ state: redact(state, presence, token, now, getSet, allSets, false), serverNow: now, result: { text: false } });
  } catch (e) {
    if (e instanceof RoomNotFoundError) return NextResponse.json({ error: "ルームが見つかりません" }, { status: 404 });
    if (e instanceof EngineError) return NextResponse.json({ error: e.message }, { status: 409 });
    return storeErrorResponse(e);
  }
}

/**
 * 絵を読む。game はゲーム番号（RedactedState.shiri.game）。
 * - kind=view（ゲーム中）: 一番新しい描き終えた絵（次に描く人が見る）と、描いている途中の絵
 * - kind=all（結果画面）: 全部の絵。ゲーム中は前の絵より古い絵は見せない
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await ctx.params;
  const game = Number(req.nextUrl.searchParams.get("game"));
  const kind = req.nextUrl.searchParams.get("kind");
  if (!Number.isInteger(game) || game < 1 || (kind !== "view" && kind !== "all"))
    return NextResponse.json({ error: "不正なリクエストです" }, { status: 400 });
  try {
    if (kind === "view") {
      const [pictures, live] = await Promise.all([loadShiriPictures(roomId, game), loadShiriLive(roomId, game)]);
      return NextResponse.json({ latest: pictures[pictures.length - 1] ?? null, live });
    }
    const state = await getStore().getRoom(roomId);
    if (!state) return NextResponse.json({ error: "ルームが見つかりません" }, { status: 404 });
    normalizeRoom(state);
    const g = state.shiriGame;
    // 結果を出し終えて次のゲームが始まっていても、前のゲームの絵は見られるようにする
    if (g && g.game === game && state.phase === "question") return NextResponse.json({ error: "まだ答え合わせ前です" }, { status: 409 });
    return NextResponse.json({ pictures: await loadShiriPictures(roomId, game) });
  } catch (e) {
    return storeErrorResponse(e);
  }
}
