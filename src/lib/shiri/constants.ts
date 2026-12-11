/** 絵しりとりの設定と、しりとりの文字の扱い（クライアントからも読む） */

export const SHIRI_MIN_PLAYERS = 2;
export const SHIRI_MAX_PLAYERS = 12;
export const SHIRI_SECONDS_OPTIONS = [60, 90, 120] as const;
export const SHIRI_DEFAULT_SECONDS = 90;
export const SHIRI_LAPS_OPTIONS = [1, 2, 3] as const;
export const SHIRI_DEFAULT_LAPS = 2;
/** 最初の言葉。1人目はこの最後の文字（り）から始まる言葉を描く */
export const SHIRI_START_WORD = "しりとり";
/** 描いたものとして入力できる言葉の長さ */
export const SHIRI_WORD_MAX = 12;
/** 描いている途中の絵を送る間隔の下限（ミリ秒） */
export const SHIRI_LIVE_INTERVAL_MS = 350;
/** 絵を読み直す間隔（ミリ秒） */
export const SHIRI_POLL_MS = 1200;

const SMALL: Record<string, string> = {
  ぁ: "あ", ぃ: "い", ぅ: "う", ぇ: "え", ぉ: "お", っ: "つ", ゃ: "や", ゅ: "ゆ", ょ: "よ", ゎ: "わ", ゕ: "か", ゖ: "け",
};

/** カタカナをひらがなにする（ヴ・ー はそのまま） */
export function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => (c === "ヴ" ? "ゔ" : String.fromCharCode(c.charCodeAt(0) - 0x60)));
}

/** 入力された言葉を整える（前後の空白を取り、全角・半角のゆれをそろえる） */
export function cleanShiriWord(s: string): string {
  return s.normalize("NFKC").replace(/\s+/g, "").replace(/[-‐−―]/g, "ー");
}

/** しりとりに使える言葉か。使えなければ理由を返す */
export function shiriWordError(word: string): string | null {
  const w = cleanShiriWord(word);
  if (!w) return "描いたものを入力してください";
  if (!/^[ぁ-ゖァ-ヺー]+$/.test(w)) return "ひらがなかカタカナで入力してください";
  if (w.startsWith("ー")) return "「ー」から始まる言葉は使えません";
  if ([...w].length < 2) return "2文字以上の言葉にしてください";
  if ([...w].length > SHIRI_WORD_MAX) return `${SHIRI_WORD_MAX}文字までにしてください`;
  if (/[んン]ー*$/.test(w)) return "「ん」で終わる言葉は使えません";
  return null;
}

/** 濁点・半濁点を取った文字（つなぎ目は「は」と「ば」「ぱ」を同じとみなす） */
function base(c: string): string {
  return c.normalize("NFD").replace(/[゙゚]/g, "").normalize("NFC");
}

/** 言葉の最後の文字（伸ばす音「ー」は1つ前の文字、小さい文字は大きい文字にする） */
export function lastKana(word: string): string {
  const chars = [...toHiragana(cleanShiriWord(word))].filter((c) => c !== "ー");
  const c = chars[chars.length - 1] ?? "";
  return SMALL[c] ?? c;
}

/** 言葉の最初の文字 */
export function firstKana(word: string): string {
  const c = [...toHiragana(cleanShiriWord(word))][0] ?? "";
  return SMALL[c] ?? c;
}

/** prev の次に next を言ってしりとりがつながるか（濁点・半濁点の違いは同じとみなす） */
export function shiriLinked(prev: string, next: string): boolean {
  const a = lastKana(prev);
  const b = firstKana(next);
  return !!a && !!b && base(a) === base(b);
}

export function shiriResultText(rec: { score: number; total: number }): string {
  return rec.total > 0 && rec.score === rec.total ? `全部つながった！（${rec.total}）` : `${rec.score} / ${rec.total} つながった`;
}

export function formatShiriSeconds(s: number): string {
  return s % 60 === 0 ? `${s / 60}分` : `${s}秒`;
}
