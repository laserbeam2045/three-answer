/**
 * お絵描きレースの判定（サーバー専用）。
 * 1. Claude に絵だけを見せて（お題は教えない）、何の絵かの答えを最大3つもらう。文字が書かれていないかも見てもらい、書かれていたらはじく
 * 2. 答えがお題と同じかを、手元の照合（表記をそろえて比べる）で確かめ、一致しなければ Jev に表記ゆれ・言い換えを判定させる
 * Claude を使うには環境変数 ANTHROPIC_API_KEY が要る
 */
import Anthropic from "@anthropic-ai/sdk";
import type { DrawPrompt } from "../types";
import { askJevNoul, JEV_MIN_PROBABILITY, type JevOptions } from "../bomber/jev";
import { normalizeAnswer } from "../bomber/match";

/** 絵を見る AI のモデル。速さと値段を優先して Haiku を使う（もっと賢くしたいときは claude-sonnet-5-5 などに替える） */
export const DRAW_MODEL = "claude-haiku-5-5";
const TIMEOUT_MS = 8000;
const MAX_GUESSES = 3;

export class DrawAiError extends Error {}

const SYSTEM = [
  "You are the guesser in a fast Pictionary-style party game.",
  "Players draw with a finger on a phone: black lines on a white background, rough and often unfinished.",
  "Look at the doodle and name the concrete thing it depicts.",
  `Reply with up to ${MAX_GUESSES} guesses, most likely first. Each guess must be a short everyday Japanese noun written the way Japanese people normally write it (e.g. 「ねこ」「くるま」「りんご」「傘」), not a description of the lines or shapes.`,
  "Give different things as the guesses, not synonyms of the same thing.",
  "If the canvas is empty, reply with an empty list.",
  "Players are not allowed to write words. Set has_text to true if the canvas contains any readable writing: letters, words, hiragana, katakana, kanji or other characters (even a single character, even if it is part of the picture, like a word on a sign or a label).",
  "Digits that naturally belong to the object (numbers on a clock face or a calendar) and plain shapes that merely look like a letter (a circle, a cross, a tick) do not count. If you are not sure, set has_text to false.",
].join("\n");

const SCHEMA = {
  type: "object",
  properties: {
    has_text: { type: "boolean" },
    guesses: { type: "array", items: { type: "string" } },
  },
  required: ["has_text", "guesses"],
  additionalProperties: false,
} as const;

let defaultClient: Anthropic | null = null;
function anthropic(): Anthropic {
  defaultClient ??= new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 });
  return defaultClient;
}

/** Claude を使える設定があるか */
export function drawAiConfigured(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

/** data URL を、Claude に渡す画像の形にする。対応していない形式なら null */
export function parseImageDataUrl(dataUrl: unknown): { mediaType: "image/png" | "image/jpeg" | "image/webp"; data: string } | null {
  if (typeof dataUrl !== "string") return null;
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) return null;
  return { mediaType: m[1] as "image/png" | "image/jpeg" | "image/webp", data: m[2] };
}

export interface DrawingGuess {
  /** 何の絵かの答え（可能性の高い順、最大3つ） */
  guesses: string[];
  /** 文字が書かれている（文字で答えを伝える不正。はじく） */
  hasText: boolean;
}

/** 絵を Claude に見せて、何の絵かの答え（最大3つ）と、文字が書かれているかをもらう */
export async function guessDrawing(dataUrl: string, client: Anthropic = anthropic()): Promise<DrawingGuess> {
  const img = parseImageDataUrl(dataUrl);
  if (!img) throw new DrawAiError("絵の形式が正しくありません");
  let res: Anthropic.Message;
  try {
    res = await client.messages.create({
      model: DRAW_MODEL,
      max_tokens: 250,
      // 速く返してほしいので、考える時間を取らせない
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } },
            { type: "text", text: "これは何の絵？" },
          ],
        },
      ],
    });
  } catch (e) {
    console.warn("[draw] Claude request failed:", e instanceof Error ? e.message : e);
    throw new DrawAiError("AI に絵を見せられませんでした。もう一度描いてみてください");
  }
  if (res.stop_reason === "refusal") return { guesses: [], hasText: false };
  const text = res.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text ?? "";
  try {
    const parsed = JSON.parse(text) as { guesses?: unknown; has_text?: unknown };
    const guesses = Array.isArray(parsed.guesses) ? parsed.guesses : [];
    return {
      guesses: guesses
        .filter((g): g is string => typeof g === "string")
        .map((g) => g.trim().slice(0, 30))
        .filter(Boolean)
        .slice(0, MAX_GUESSES),
      hasText: parsed.has_text === true,
    };
  } catch {
    return { guesses: [], hasText: false };
  }
}

/** 「〜の絵」「〜のイラスト」のような言い方を取り除いて、表記をそろえる */
function normalizeGuess(guess: string): string {
  return normalizeAnswer(guess.replace(/(の(絵|え|イラスト|いらすと|落書き|らくがき))$/u, ""));
}

/** 手元の照合で、答えがお題と同じ書き方か */
export function matchesPromptLocally(prompt: Pick<DrawPrompt, "display" | "accept">, guess: string): boolean {
  const g = normalizeGuess(guess);
  if (!g) return false;
  return [prompt.display, ...(prompt.accept ?? [])].some((f) => normalizeAnswer(f) === g);
}

const CRITERIA = {
  true:
    "お題と同じものを言っている。例: 猫／ネコ／子猫／三毛猫／ねこの顔→ねこ（書き方の違い・その種類の一つ・その一部を描いたものとしての呼び方）、" +
    "自動車／乗用車→くるま、アップル→りんご、お日さま→たいよう、マグ→マグカップ",
  false:
    "お題とは別のもの。例: 犬／トラ→ねこ（似ているが別の生き物）、ねこじゃらし→ねこ（名前に含むだけの別のもの）、" +
    "果物→りんご（意味が広すぎる）、バス→くるま（別の乗り物）、雲→くも（お題が「蜘蛛」の意味のとき、読みが同じだけの別のもの）",
};

const cache = new Map<string, boolean>();
const CACHE_LIMIT = 3000;

export interface DrawJudgeResult {
  correct: boolean;
  /** 正解になった AI の答え */
  guess: string | null;
  /** Jev の判定で正解になった */
  ai: boolean;
}

/** お題が何を指すかを Jev に伝える言葉（同じ読みで別のものがあるお題のため、別の書き方も添える） */
function promptLabel(prompt: Pick<DrawPrompt, "display" | "accept">): string {
  const alt = (prompt.accept ?? []).filter((a) => !/^[a-z0-9 .-]+$/i.test(a)).slice(0, 2);
  return alt.length > 0 ? `${prompt.display}（${alt.join("・")}）` : prompt.display;
}

/** AI の答えのどれかがお題と同じなら正解。手元の照合で一致しなければ Jev に聞く */
export async function judgeDrawGuesses(
  prompt: Pick<DrawPrompt, "id" | "display" | "accept">,
  guesses: string[],
  opts: JevOptions = {}
): Promise<DrawJudgeResult> {
  const local = guesses.find((g) => matchesPromptLocally(prompt, g));
  if (local) return { correct: true, guess: local, ai: false };

  const ask: { i: number; guess: string; key: string }[] = [];
  for (const [i, guess] of guesses.entries()) {
    const n = normalizeGuess(guess);
    if (!n) continue;
    const key = `${prompt.id}\u0000${n}`;
    const cached = cache.get(key);
    if (cached === true) return { correct: true, guess, ai: true };
    if (cached === undefined) ask.push({ i, guess, key });
  }
  if (ask.length === 0) return { correct: false, guess: null, ai: false };

  const label = promptLabel(prompt);
  const questions: Record<string, unknown> = {};
  for (const q of ask) {
    questions[`g${q.i}`] = {
      type: "noul",
      instructions: `絵を見た AI の答え「${q.guess}」は、お題「${label}」と同じものを言っているか？`,
      criteria: CRITERIA,
    };
  }
  const answers = await askJevNoul(
    ["お絵描きゲーム。プレイヤーがお題の絵を描き、AI が何の絵かを答えた。", `お題: 「${label}」`].join("\n"),
    questions,
    opts
  );
  // 問い合わせに失敗したときは覚えない（次の絵でもう一度聞く）
  if (!answers) return { correct: false, guess: null, ai: false };
  if (cache.size >= CACHE_LIMIT) cache.clear();
  let hit: string | null = null;
  for (const q of ask) {
    const ok = (answers[`g${q.i}`] ?? 0) >= JEV_MIN_PROBABILITY;
    cache.set(q.key, ok);
    if (ok && hit === null) hit = q.guess;
  }
  return hit ? { correct: true, guess: hit, ai: true } : { correct: false, guess: null, ai: false };
}
