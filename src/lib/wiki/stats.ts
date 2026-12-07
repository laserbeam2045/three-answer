/**
 * 黒ひげWiki一発の、記事ごとのこれまでの出題の記録（サーバー専用。全ルーム共通）。
 * 記事の難しさ（当てられるまでに公開される数）の見込みに使い、得点の補正と、出す記事の選び方に反映する。
 * 本番は Upstash Redis のハッシュ（キー wiki:stats:v1、フィールド n:<記事ID> = 回数, s:<記事ID> = 合計）。
 * Redis が無いローカル開発では、プロセスのメモリに置く。
 */
import { Redis } from "@upstash/redis";
import type { WikiStats } from "../types";

const KEY = "wiki:stats:v1";
/** 読み込んだ記録を使い回す時間（Redis への問い合わせを減らす。記録はゆっくりしか変わらない） */
const CACHE_MS = 5 * 60_000;

let cache: { stats: WikiStats; at: number } | null = null;

function redis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  return url && token ? new Redis({ url, token }) : null;
}

function memory(): WikiStats {
  const g = globalThis as unknown as { __wikiStats?: WikiStats };
  g.__wikiStats ??= {};
  return g.__wikiStats;
}

/** ハッシュの中身（n:<ID>, s:<ID>）を記録にする */
export function parseWikiStats(hash: Record<string, unknown> | null | undefined): WikiStats {
  const stats: WikiStats = {};
  for (const [field, raw] of Object.entries(hash ?? {})) {
    const m = /^([ns]):(\d+)$/.exec(field);
    const v = Number(raw);
    if (!m || !Number.isFinite(v)) continue;
    const id = Number(m[2]);
    const st = (stats[id] ??= { n: 0, sum: 0 });
    if (m[1] === "n") st.n = v;
    else st.sum = v;
  }
  return stats;
}

/** 記録を読む。読めなかったときは undefined（その回は補正なしで出題する） */
export async function loadWikiStats(): Promise<WikiStats | undefined> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.stats;
  try {
    const r = redis();
    const stats = r ? parseWikiStats(await r.hgetall<Record<string, unknown>>(KEY)) : memory();
    cache = { stats, at: now };
    return stats;
  } catch (e) {
    console.warn("[wiki] 出題の記録を読み込めませんでした:", e instanceof Error ? e.message : e);
    return cache?.stats;
  }
}

/** 終わった回を記録に足す（value = 当てられるまでに公開された数。当てられなかった回はそれに WIKI_MISSED_EXTRA を足したもの） */
export async function recordWikiStats(entries: { id: number; value: number }[]): Promise<void> {
  if (entries.length === 0) return;
  // 読み込み済みの記録にも足しておく（次に読み直すまでの間も反映されるように）
  const local = cache?.stats;
  const mem = redis() ? null : memory();
  // メモリだけのときは、読み込み済みの記録とメモリの記録が同じものなので、1回だけ足す
  const targets = [...new Set([local, mem])].filter((t): t is WikiStats => !!t);
  for (const e of entries) {
    for (const target of targets) {
      const st = (target[e.id] ??= { n: 0, sum: 0 });
      st.n += 1;
      st.sum += e.value;
    }
  }
  const r = redis();
  if (!r) return;
  try {
    const p = r.pipeline();
    for (const e of entries) {
      p.hincrby(KEY, `n:${e.id}`, 1);
      p.hincrby(KEY, `s:${e.id}`, e.value);
    }
    await p.exec();
  } catch (e) {
    console.warn("[wiki] 出題の記録を保存できませんでした:", e instanceof Error ? e.message : e);
  }
}
