/**
 * 黒ひげWiki一発の決まりごと（数値）。クライアントからも使うので、サーバー専用のものは import しない
 */
export const WIKI_MIN_PLAYERS = 2;
export const WIKI_MAX_PLAYERS = 8;
/** 1人が刺される側になる回数の選択肢 */
export const WIKI_ROUNDS_OPTIONS = [1, 2, 3];
export const WIKI_DEFAULT_ROUNDS = 2;
/** 1回の出題で公開できるリンクの数の上限。ここまで公開して当てられなければ、刺す側の勝ち */
export const WIKI_MAX_REVEALS = 30;
/** 刺す側がリンクを選ぶ時間（秒）。時間切れなら、ランダムなリンクが自動で公開される */
export const WIKI_REVEAL_SECONDS = 30;
/** 出題の最初の1つだけは、刺す側が記事を読む時間のぶん長くする */
export const WIKI_FIRST_REVEAL_SECONDS = 45;
/** 刺される側が答える時間（秒）。時間切れならパス */
export const WIKI_GUESS_SECONDS = 45;
/**
 * 刺される側の得点: 200点から、公開されたリンク1つにつき10点ずつ減る（最低10点、最高300点）。
 * 記事の難しさで補正する（平均より早く当てるほど高く、難しい記事で時間がかかっても大きくは負けない）。
 * はずれ1回ごとに WIKI_MISS_PENALTY 点引く（パスは引かない）
 */
export const WIKI_GUESSER_BASE = 200;
export const WIKI_GUESSER_STEP = 10;
export const WIKI_GUESSER_MIN = 10;
export const WIKI_GUESSER_MAX = 300;
export const WIKI_MISS_PENALTY = 10;
/** 刺す側の得点: 自分が公開したリンク1つにつき10点（記事の難しさで5〜20点に補正。ドボンした人は半分） */
export const WIKI_REVEAL_POINTS = 10;
export const WIKI_REVEAL_POINTS_MIN = 5;
export const WIKI_REVEAL_POINTS_MAX = 20;

/**
 * 記事の難しさ。expected = この記事が当てられるまでに公開される数の見込み（これまでの記録から）、
 * baseline = 全記事の平均。記録が無いうちは、どちらも WIKI_BASE_EXPECTED（補正なし）
 */
export interface WikiDifficulty {
  expected: number;
  baseline: number;
}
/** 記録が無いときの、当てられるまでに公開される数の見込み */
export const WIKI_BASE_EXPECTED = 12;
/** 記録の少ない記事は、同じ種類（人物／それ以外）の平均に寄せる。その重み（記録何回ぶんとみなすか） */
export const WIKI_PRIOR_WEIGHT = 3;
/** 当てられなかった回は、公開された数にこれを足した数として記録する */
export const WIKI_MISSED_EXTRA = 5;
/** 記録が WIKI_STATS_MIN_N 回以上あり、見込みがこの範囲の外の記事（簡単すぎる・難しすぎる）は出さない */
export const WIKI_STATS_MIN_N = 3;
export const WIKI_EASY_LIMIT = 4;
export const WIKI_HARD_LIMIT = 27;

const NO_DIFFICULTY: WikiDifficulty = { expected: WIKI_BASE_EXPECTED, baseline: WIKI_BASE_EXPECTED };

/** 難しさの補正（何個ぶん）。プラスなら平均より難しい記事 */
export function wikiDifficultyShift(d: WikiDifficulty = NO_DIFFICULTY): number {
  return d.expected - d.baseline;
}

/** 公開されたリンクが count 個のときに当てた、刺される側の得点（misses = それまでのはずれの数） */
export function wikiGuesserPoints(count: number, misses = 0, d: WikiDifficulty = NO_DIFFICULTY): number {
  const raw = WIKI_GUESSER_BASE - WIKI_GUESSER_STEP * (count - wikiDifficultyShift(d)) - WIKI_MISS_PENALTY * misses;
  return Math.min(WIKI_GUESSER_MAX, Math.max(WIKI_GUESSER_MIN, Math.round(raw)));
}

/** 刺す側の、リンク1つあたりの得点（難しい記事ほど公開が多くなるので、そのぶん1つあたりを下げる） */
export function wikiRevealValue(d: WikiDifficulty = NO_DIFFICULTY): number {
  const v = Math.round((WIKI_REVEAL_POINTS * d.baseline) / Math.max(1, d.expected));
  return Math.min(WIKI_REVEAL_POINTS_MAX, Math.max(WIKI_REVEAL_POINTS_MIN, v));
}

/** 刺す側の得点（公開した数から）。ドボンした人は半分（端数は切り捨て） */
export function wikiRevealerPoints(reveals: number, dobon: boolean, value: number = WIKI_REVEAL_POINTS): number {
  const p = reveals * value;
  return dobon ? Math.floor(p / 2) : p;
}
/** この時間ポーリングが途絶えた参加者は、タブを閉じた・通信が切れたとみなして外す */
export const WIKI_GONE_MS = 15_000;
/** ルームで覚えておく、出した記事の数の上限（古いものから忘れる） */
export const WIKI_ASKED_LIMIT = 2000;

/** これまでの記録に出す、黒ひげWiki一発の優勝者（同点なら全員） */
export function wikiWinnerText(rec: { score: number; ranking?: { name: string; score: number }[] }): string {
  const names = (rec.ranking ?? []).filter((r) => r.score === rec.score).map((r) => r.name);
  return `優勝 ${names.join("・")}（${rec.score}点）`;
}

/** 記事の URL（ja.wikipedia.org） */
export function wikiUrl(title: string): string {
  return `https://ja.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}
