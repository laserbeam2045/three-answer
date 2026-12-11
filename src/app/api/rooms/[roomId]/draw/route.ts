import { NextRequest, NextResponse } from "next/server";
import { EngineError, normalizeRoom, tick } from "@/lib/engine";
import { drawClear, drawPromptToJudge } from "@/lib/draw/engine";
import { DrawAiError, drawAiConfigured, guessDrawing, judgeDrawGuesses, parseImageDataUrl } from "@/lib/draw/ai";
import { DRAW_IMAGE_MAX_CHARS, DRAW_MIN_INTERVAL_MS } from "@/lib/draw/constants";
import { loadClearedDrawings, loadLiveDrawings, saveClearedDrawing, saveLiveDrawing } from "@/lib/draw/storage";
import { publicIdOf } from "@/lib/publicId";
import { redact } from "@/lib/redact";
import { getStore, RoomNotFoundError } from "@/lib/store";
import { storeErrorResponse } from "../../storeError";
import { allSets, getSet } from "@/lib/sets";

export const runtime = "nodejs";
export const preferredRegion = "hnd1";
export const dynamic = "force-dynamic";

/** 参加者ごとの、最後に判定を頼んだ時刻（同じインスタンスに来た分だけ。連打を防ぐ目安） */
const lastAt = new Map<string, number>();

/**
 * お絵描きレース: 描いた絵を AI に見せる（指を離すたびにクライアントが送る）。
 * 送られた絵は「いま描いている絵」としてほかの人にも見せ、AI に当ててもらえたら次のお題へ進める。
 * body: { token, index（描いているお題の位置）, image（data URL。何も描いていなければ null） }
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await ctx.params;
  let body: { token?: unknown; index?: unknown; image?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "不正なリクエストです" }, { status: 400 });
  }
  const token = typeof body.token === "string" ? body.token : "";
  const index = typeof body.index === "number" && Number.isInteger(body.index) ? body.index : -1;
  const image = body.image === null ? null : typeof body.image === "string" ? body.image : undefined;
  if (!token || index < 0 || image === undefined) return NextResponse.json({ error: "不正なリクエストです" }, { status: 400 });
  if (image !== null && (image.length > DRAW_IMAGE_MAX_CHARS || !parseImageDataUrl(image)))
    return NextResponse.json({ error: "絵の形式が正しくありません" }, { status: 400 });

  const now = Date.now();
  const prev = lastAt.get(token) ?? 0;
  if (now - prev < DRAW_MIN_INTERVAL_MS) return NextResponse.json({ error: "少し待ってから描いてください" }, { status: 429 });
  lastAt.set(token, now);
  if (lastAt.size > 5000) lastAt.clear();

  const store = getStore();
  try {
    const { state: current, presence } = await store.touchAndLoad(roomId, token, true, now);
    if (!current) throw new RoomNotFoundError();
    normalizeRoom(current);
    if (current.mode !== "draw") throw new EngineError("お絵描きレースのモードではありません");
    const prompt = drawPromptToJudge(current, token, index, now);
    const game = current.drawRace!.game;
    const id = publicIdOf(token);

    if (image === null) {
      await saveLiveDrawing(roomId, game, id, { index, prompt: prompt.display, image: null, guesses: [], at: now });
      return NextResponse.json({ result: { guesses: [], correct: false } });
    }
    if (!drawAiConfigured() && process.env.NODE_ENV === "production") {
      return NextResponse.json({ error: "AI の準備ができていません（ANTHROPIC_API_KEY が未設定です）" }, { status: 503 });
    }

    // 開発中に AI の鍵が無くても画面を確かめられるよう、DRAW_FAKE_AI=1 なら、ある程度描き込んだ絵をお題として当てる（本番では使わない）
    const fake = process.env.NODE_ENV !== "production" && process.env.DRAW_FAKE_AI === "1";
    // （開発用: DRAW_FAKE_AI_TEXT=1 なら、文字が書かれている扱いにする）
    const seen = fake
      ? {
          guesses: image.length > 9000 ? ["なにか", prompt.accept?.[0] ?? prompt.display] : ["せん", "まる"],
          hasText: process.env.DRAW_FAKE_AI_TEXT === "1",
        }
      : await guessDrawing(image);
    // 文字が書かれていたら、当たっていても認めない（AI の答えも見せない）
    if (seen.hasText) {
      await saveLiveDrawing(roomId, game, id, { index, prompt: prompt.display, image, guesses: [], at: now });
      return NextResponse.json({ result: { guesses: [], correct: false, text: true } });
    }
    const guesses = seen.guesses;
    const judged = guesses.length > 0 ? await judgeDrawGuesses(prompt, guesses) : { correct: false, guess: null, ai: false };
    if (!judged.correct) {
      await saveLiveDrawing(roomId, game, id, { index, prompt: prompt.display, image, guesses, at: now });
      return NextResponse.json({ result: { guesses, correct: false } });
    }

    // 当たり: 次のお題へ進める（AI を待つ間にレースが終わっていたら進めない）
    let cleared = false;
    const state = await store.mutate(roomId, (s) => {
      cleared = false;
      tick(s, presence, now, getSet);
      if (s.mode !== "draw" || s.drawRace?.game !== game) return false;
      try {
        drawClear(s, token, index, now);
      } catch (e) {
        if (e instanceof EngineError) return false;
        throw e;
      }
      cleared = true;
      tick(s, presence, now, getSet);
      return true;
    });
    if (cleared) {
      await Promise.all([
        saveClearedDrawing(roomId, game, { id, index, prompt: prompt.display, guess: judged.guess!, ai: judged.ai || undefined, image }),
        saveLiveDrawing(roomId, game, id, { index: index + 1, prompt: "", image: null, guesses: [], at: now }),
      ]);
    }
    return NextResponse.json({
      state: redact(state, presence, token, now, getSet, allSets, false),
      serverNow: now,
      result: { guesses, correct: cleared, guess: judged.guess, ai: judged.ai },
    });
  } catch (e) {
    if (e instanceof RoomNotFoundError) return NextResponse.json({ error: "ルームが見つかりません" }, { status: 404 });
    if (e instanceof EngineError) return NextResponse.json({ error: e.message }, { status: 409 });
    if (e instanceof DrawAiError) return NextResponse.json({ error: e.message }, { status: 502 });
    return storeErrorResponse(e);
  }
}

/**
 * 絵を読む。kind=live: レース中にいま描いている絵, kind=done: 当ててもらえた絵（結果画面）。
 * game はレース番号（RedactedState.draw.game）
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await ctx.params;
  const game = Number(req.nextUrl.searchParams.get("game"));
  const kind = req.nextUrl.searchParams.get("kind");
  if (!Number.isInteger(game) || game < 1 || (kind !== "live" && kind !== "done"))
    return NextResponse.json({ error: "不正なリクエストです" }, { status: 400 });
  try {
    if (kind === "done") return NextResponse.json({ pictures: await loadClearedDrawings(roomId, game) });
    const live = await loadLiveDrawings(roomId, game);
    return NextResponse.json({ live: Object.entries(live).map(([id, e]) => ({ id, ...e })) });
  } catch (e) {
    return storeErrorResponse(e);
  }
}
