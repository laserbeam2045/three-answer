/** お絵描きレースの設定（クライアントからも読む） */
export const DRAW_MIN_PLAYERS = 1;
export const DRAW_MAX_PLAYERS = 12;
export const DRAW_SECONDS_OPTIONS = [120, 180, 300] as const;
export const DRAW_DEFAULT_SECONDS = 180;
/** AI に見せる絵の大きさ（px、正方形） */
export const DRAW_IMAGE_SIZE = 256;
/** 送られてくる絵（data URL）の長さの上限 */
export const DRAW_IMAGE_MAX_CHARS = 200_000;
/** 1人が判定を頼める間隔の下限（ミリ秒）。指を離すたびに送るので短め */
export const DRAW_MIN_INTERVAL_MS = 350;
/** ほかの人の絵を読み直す間隔（ミリ秒） */
export const DRAW_LIVE_POLL_MS = 1200;

export function drawWinnerText(rec: { score: number; ranking?: { name: string; score: number; rank?: number }[] }): string {
  // 同じ枚数なら先に達した人が上なので、1位の人だけ（まったく同じなら全員）
  const names = (rec.ranking ?? []).filter((r) => (r.rank ?? (r.score === rec.score ? 1 : 0)) === 1).map((r) => r.name);
  return `優勝 ${names.join("・")}（${rec.score}枚）`;
}

export function formatDrawSeconds(s: number): string {
  return s % 60 === 0 ? `${s / 60}分` : `${Math.floor(s / 60)}分${s % 60}秒`;
}
