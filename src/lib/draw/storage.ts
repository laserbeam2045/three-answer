/**
 * お絵描きレースの絵の保存先（サーバー専用）。絵は大きいのでルームの状態には入れず、別のハッシュに置く。
 * - live: 参加者ごとの、いま描いている絵（指を離すたびに上書き。ほかの人がレース中に見る）
 * - done: AI に当ててもらえた絵（結果画面で見せる）
 * 本番は Upstash Redis のハッシュ（キー draw:<ルーム>:<レース番号>:live / :done）。Redis が無いときはメモリに置く
 */
import { Redis } from "@upstash/redis";
import type { DrawnPicture, ShiriPicture } from "../types";

const TTL_SECONDS = 6 * 60 * 60;

export interface DrawLiveEntry {
  /** 描いているお題の位置 */
  index: number;
  /** 描いているお題（自分がまだ着いていないお題なら、画面では隠す） */
  prompt: string;
  /** いまの絵（何も描いていなければ null） */
  image: string | null;
  /** この絵への AI の答え（まだ聞いていなければ空） */
  guesses: string[];
  at: number;
}

let client: Redis | null | undefined;
function redis(): Redis | null {
  if (client !== undefined) return client;
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  client = url && token ? new Redis({ url, token }) : null;
  return client;
}

function memory(): Map<string, Map<string, string>> {
  const g = globalThis as unknown as { __drawStore?: Map<string, Map<string, string>> };
  g.__drawStore ??= new Map();
  return g.__drawStore;
}

const key = (roomId: string, game: number, kind: "live" | "done") => `draw:${roomId}:${game}:${kind}`;

async function hset(k: string, field: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value);
  const r = redis();
  if (!r) {
    const m = memory();
    if (!m.has(k)) m.set(k, new Map());
    m.get(k)!.set(field, json);
    return;
  }
  const p = r.pipeline();
  p.hset(k, { [field]: json });
  p.expire(k, TTL_SECONDS);
  await p.exec();
}

async function hgetall<T>(k: string): Promise<Record<string, T>> {
  const r = redis();
  const raw: Record<string, unknown> = r
    ? ((await r.hgetall<Record<string, unknown>>(k)) ?? {})
    : Object.fromEntries(memory().get(k) ?? new Map());
  const out: Record<string, T> = {};
  for (const [f, v] of Object.entries(raw)) {
    try {
      // Upstash のクライアントは JSON を自動で読み込むことがあるので、文字列のときだけ読む
      out[f] = (typeof v === "string" ? JSON.parse(v) : v) as T;
    } catch {
      // 壊れた値は飛ばす
    }
  }
  return out;
}

/** いま描いている絵を保存する（field = 描いた人の公開 ID） */
export function saveLiveDrawing(roomId: string, game: number, id: string, entry: DrawLiveEntry): Promise<void> {
  return hset(key(roomId, game, "live"), id, entry);
}

export function loadLiveDrawings(roomId: string, game: number): Promise<Record<string, DrawLiveEntry>> {
  return hgetall<DrawLiveEntry>(key(roomId, game, "live"));
}

/** 当ててもらえた絵を保存する */
export function saveClearedDrawing(roomId: string, game: number, picture: DrawnPicture): Promise<void> {
  return hset(key(roomId, game, "done"), `${picture.id}:${picture.index}`, picture);
}

export async function loadClearedDrawings(roomId: string, game: number): Promise<DrawnPicture[]> {
  const all = await hgetall<DrawnPicture>(key(roomId, game, "done"));
  return Object.values(all).sort((a, b) => a.index - b.index);
}

// ---------- 絵しりとり（キー shiri:<ルーム>:<ゲーム番号>:pics / :live） ----------

const shiriKey = (roomId: string, game: number, kind: "pics" | "live") => `shiri:${roomId}:${game}:${kind}`;

/** 描き終えた絵を保存する（field = 手番） */
export function saveShiriPicture(roomId: string, game: number, picture: ShiriPicture): Promise<void> {
  return hset(shiriKey(roomId, game, "pics"), String(picture.turn), picture);
}

export async function loadShiriPictures(roomId: string, game: number): Promise<ShiriPicture[]> {
  const all = await hgetall<ShiriPicture>(shiriKey(roomId, game, "pics"));
  return Object.values(all).sort((a, b) => a.turn - b.turn);
}

/** 描いている途中の絵（今の手番の1枚だけ。何も描いていなければ image は null） */
export function saveShiriLive(roomId: string, game: number, live: { turn: number; image: string | null }): Promise<void> {
  return hset(shiriKey(roomId, game, "live"), "cur", live);
}

export async function loadShiriLive(roomId: string, game: number): Promise<{ turn: number; image: string | null } | null> {
  const all = await hgetall<{ turn: number; image: string | null }>(shiriKey(roomId, game, "live"));
  return all.cur ?? null;
}
