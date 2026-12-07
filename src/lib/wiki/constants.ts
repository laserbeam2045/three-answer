/**
 * 黒ひげWiki一発の決まりごと（数値）。クライアントからも使うので、サーバー専用のものは import しない
 */
export const WIKI_MIN_PLAYERS = 2;
export const WIKI_MAX_PLAYERS = 8;
/** 1人が刺される側になる回数の選択肢 */
export const WIKI_ROUNDS_OPTIONS = [1, 2, 3];
export const WIKI_DEFAULT_ROUNDS = 1;
/** 1回の出題で公開できるリンクの数の上限。ここまで公開して当てられなければ、刺す側の勝ち */
export const WIKI_MAX_REVEALS = 30;
/** 刺す側がリンクを選ぶ時間（秒）。時間切れなら、ランダムなリンクが自動で公開される */
export const WIKI_REVEAL_SECONDS = 30;
/** 出題の最初の1つだけは、刺す側が記事を読む時間のぶん長くする */
export const WIKI_FIRST_REVEAL_SECONDS = 45;
/** 刺される側が答える時間（秒）。時間切れならパス */
export const WIKI_GUESS_SECONDS = 45;
/** 刺される側の得点: 200点から、公開されたリンク1つにつき10点ずつ減る（最低10点） */
export const WIKI_GUESSER_BASE = 200;
export const WIKI_GUESSER_STEP = 10;
export const WIKI_GUESSER_MIN = 10;
/** 刺す側の得点: 自分が公開したリンク1つにつき10点（当てられたときに最後に公開した人＝ドボンは、その半分） */
export const WIKI_REVEAL_POINTS = 10;
/** 刺す側の得点（公開した数から）。ドボンした人は半分（端数は切り捨て） */
export function wikiRevealerPoints(reveals: number, dobon: boolean): number {
  const p = reveals * WIKI_REVEAL_POINTS;
  return dobon ? Math.floor(p / 2) : p;
}
/** この時間ポーリングが途絶えた参加者は、タブを閉じた・通信が切れたとみなして外す */
export const WIKI_GONE_MS = 15_000;
/** ルームで覚えておく、出した記事の数の上限（古いものから忘れる） */
export const WIKI_ASKED_LIMIT = 2000;

/** 公開されたリンクが count 個のときに当てた、刺される側の得点 */
export function wikiGuesserPoints(count: number): number {
  return Math.max(WIKI_GUESSER_MIN, WIKI_GUESSER_BASE - WIKI_GUESSER_STEP * count);
}

/** これまでの記録に出す、黒ひげWiki一発の優勝者（同点なら全員） */
export function wikiWinnerText(rec: { score: number; ranking?: { name: string; score: number }[] }): string {
  const names = (rec.ranking ?? []).filter((r) => r.score === rec.score).map((r) => r.name);
  return `優勝 ${names.join("・")}（${rec.score}点）`;
}

/** 記事の URL（ja.wikipedia.org） */
export function wikiUrl(title: string): string {
  return `https://ja.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}
