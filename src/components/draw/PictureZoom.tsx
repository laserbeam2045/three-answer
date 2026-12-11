"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { buildPictureCard, savePictureBlob, type PictureCardText } from "./pictureCard";

/**
 * 絵を大きく見る（ファイブボンバーの写真の拡大と同じ操作）。
 * 元の絵の位置から広がって開き、タップ・上下へのスワイプ・Esc で閉じる。左右へのスワイプ（← → キー・左右のボタン）で
 * 前後の絵に切り替える。スワイプ中は絵が指についてきて、少しだけ動かして離したら元に戻る。
 * 閉じるときは元の絵の位置へ縮んで収まる
 */

const OPEN_MS = 340;
const CLOSE_MS = 300;
const SNAP_BACK_MS = 220;
const SLIDE_OUT_MS = 150;
const SLIDE_IN_MS = 220;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** 元の絵（rounded-md）と大きい絵（rounded-xl）の角の丸み */
const THUMB_RADIUS = 6;
const FRAME_RADIUS = 12;
/** これより上下に動かすか、これより速く払ったら閉じる */
const DISMISS_PX = 90;
const DISMISS_SPEED = 0.6; // px/ms
/** これより左右に動かすか、これより速く払ったら前後の絵へ */
const SWITCH_PX = 70;
const SWITCH_SPEED = 0.5; // px/ms
/** これ以上動いたらタップではなくスワイプとみなす */
const TAP_SLOP = 8;

const FULL_CLIP = `inset(0px 0px round ${FRAME_RADIUS}px)`;
const REST = "translate(0px, 0px) scale(1)";

function prefersReducedMotion(): boolean {
  return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** 大きい絵の一辺（画面の幅92%・高さ65%に収める） */
function fitSide(): number {
  return Math.round(Math.min(window.innerWidth * 0.92, window.innerHeight * 0.65, 576));
}

/** 画面に見えているか（スクロールで外れていたら、そこへは戻さない） */
function onScreen(r: DOMRect): boolean {
  return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
}

/** 大きい絵の枠（transform をかけていないときの位置 frame、一辺 side）を、元の絵に重ねる transform */
function thumbPose(thumb: DOMRect, frame: DOMRect, side: number): Keyframe {
  const k = thumb.width / side;
  const dx = thumb.left + thumb.width / 2 - (frame.left + frame.width / 2);
  const dy = thumb.top + thumb.height / 2 - (frame.top + frame.height / 2);
  return { transform: `translate(${dx}px, ${dy}px) scale(${k})`, clipPath: `inset(0px 0px round ${THUMB_RADIUS / k}px)` };
}

/** 同じ data-zoom-key の要素のうち、画面に見えているもの（スマホ用と PC 用で同じ絵が2か所にあることがある） */
export function zoomOrigin(key: string): HTMLElement | null {
  const els = [...document.querySelectorAll<HTMLElement>(`[data-zoom-key="${CSS.escape(key)}"]`)];
  return els.find((el) => onScreen(el.getBoundingClientRect())) ?? els.find((el) => el.getBoundingClientRect().width > 0) ?? null;
}

export default function PictureZoom({
  itemKey,
  image,
  title,
  lines = [],
  position,
  onNavigate,
  save,
  getOrigin,
  onClose,
}: {
  /** いま見ている絵を表す値（前後の絵に切り替わったことを知るのに使う） */
  itemKey: string;
  image: string | null;
  title: string;
  /** 題の下に出す説明（1要素が1行） */
  lines?: string[];
  /** 何枚目か（0 始まり）と全部の枚数。1枚だけのときは切り替えない */
  position?: { index: number; count: number };
  /** 前（-1）・次（+1）の絵へ */
  onNavigate?: (dir: -1 | 1) => void;
  /** 指定すると「画像を保存」ボタンを出す。保存する画像には、絵といっしょにこの文字を入れる */
  save?: { fileName: string; card: PictureCardText };
  /** 元の絵の要素（開く・閉じる動きの起点。見つからないときは、その場で拡大・縮小する） */
  getOrigin: () => HTMLElement | null;
  onClose: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const sliding = useRef(false);
  /** 切り替えた向き（次の絵を、その向きから滑り込ませる） */
  const enterFrom = useRef<-1 | 1 | null>(null);
  const drag = useRef<{
    id: number;
    x0: number;
    y0: number;
    dx: number;
    dy: number;
    axis: "x" | "y" | null;
    samples: { x: number; y: number; t: number }[];
  } | null>(null);
  const [side, setSide] = useState(fitSide);

  // 保存する画像は、見ている絵が変わるたびに前もってつくっておく（スマホの共有シートはタップの直後にしか開けないため）
  const [saveBlob, setSaveBlob] = useState<{ key: string; blob: Blob } | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "error">("idle");
  const saveSpec = save && image ? JSON.stringify([image.length, save.fileName, save.card]) : null;
  useEffect(() => {
    setSaveState("idle");
    if (!save || !image) return;
    let stopped = false;
    const key = itemKey;
    buildPictureCard(image, save.card)
      .then((blob) => {
        if (!stopped) setSaveBlob({ key, blob });
      })
      .catch(() => {
        if (!stopped) setSaveState("error");
      });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, saveSpec]);
  const readyBlob = saveBlob && saveBlob.key === itemKey ? saveBlob.blob : null;
  const onSave = async () => {
    if (!save || !readyBlob || saveState === "saving") return;
    setSaveState("saving");
    try {
      await savePictureBlob(readyBlob, save.fileName);
      setSaveState("idle");
    } catch {
      setSaveState("error");
    }
  };

  const multi = !!position && position.count > 1 && !!onNavigate;
  const canGo = (dir: -1 | 1) => multi && position!.index + dir >= 0 && position!.index + dir < position!.count;

  /** transform をかけていないときの枠の位置（枠は画面の中央に置いていて、transform は中心を基準にかける） */
  const restRect = useCallback(() => {
    const r = frameRef.current!.getBoundingClientRect();
    const t = getComputedStyle(frameRef.current!).transform;
    const m = new DOMMatrixReadOnly(t === "none" ? undefined : t);
    const cx = r.left + r.width / 2 - m.e;
    const cy = r.top + r.height / 2 - m.f;
    return new DOMRect(cx - side / 2, cy - side / 2, side, side);
  }, [side]);

  // 開く: 元の絵の位置・大きさから広げる（最初の1回だけ）
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || prefersReducedMotion()) return;
    const els = [frame, backRef.current, infoRef.current];
    // 開発時は2回呼ばれるので、前の動きを止めてから、動かしていない位置で測る
    els.forEach((el) => el?.getAnimations().forEach((a) => a.cancel()));
    const thumb = getOrigin()?.getBoundingClientRect();
    const from: Keyframe =
      thumb && onScreen(thumb)
        ? thumbPose(thumb, frame.getBoundingClientRect(), side)
        : { transform: "translate(0px, 0px) scale(0.85)", clipPath: FULL_CLIP };
    frame.animate([from, { transform: REST, clipPath: FULL_CLIP }], { duration: OPEN_MS, easing: EASE });
    backRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPEN_MS, easing: "ease-out" });
    infoRef.current?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], { duration: OPEN_MS + 100 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 前後の絵に切り替わったら、払った向きの反対側から滑り込ませる
  useLayoutEffect(() => {
    const dir = enterFrom.current;
    enterFrom.current = null;
    sliding.current = false;
    const frame = frameRef.current;
    if (!frame || dir === null) return;
    frame.getAnimations().forEach((a) => a.cancel());
    frame.style.transform = "";
    if (prefersReducedMotion()) return;
    frame.animate(
      [
        { transform: `translate(${dir * side * 0.5}px, 0px) scale(0.92)`, opacity: 0 },
        { transform: REST, opacity: 1 },
      ],
      { duration: SLIDE_IN_MS, easing: EASE }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey]);

  // 画面の大きさ（スマホの縦横）が変わったら合わせる
  useEffect(() => {
    const onResize = () => setSide(fitSide());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  /** 閉じる: いまの位置から元の絵の位置へ縮んで収まる（元の絵が画面外なら、払った向きへ小さくなって消える） */
  const close = useCallback(
    (dir: number = 0) => {
      if (closing.current) return;
      closing.current = true;
      drag.current = null;
      const frame = frameRef.current;
      if (!frame || prefersReducedMotion()) {
        onClose();
        return;
      }
      const cs = getComputedStyle(frame);
      const from: Keyframe = { transform: cs.transform === "none" ? REST : cs.transform, clipPath: cs.clipPath, opacity: cs.opacity };
      const rest = restRect();
      frame.getAnimations().forEach((a) => a.cancel());
      const thumb = getOrigin()?.getBoundingClientRect();
      const to: Keyframe =
        thumb && onScreen(thumb)
          ? { ...thumbPose(thumb, rest, side), opacity: 1 }
          : { transform: `translate(0px, ${dir * window.innerHeight * 0.4}px) scale(0.6)`, clipPath: FULL_CLIP, opacity: 0 };
      const anim = frame.animate([from, to], { duration: CLOSE_MS, easing: EASE, fill: "forwards" });
      for (const el of [backRef.current, infoRef.current]) {
        if (!el) continue;
        const o = getComputedStyle(el).opacity;
        el.getAnimations().forEach((a) => a.cancel());
        el.animate([{ opacity: o }, { opacity: 0 }], { duration: CLOSE_MS, easing: "ease-in", fill: "forwards" });
      }
      anim.onfinish = () => onClose();
    },
    [getOrigin, onClose, restRect, side]
  );

  /** 前後の絵へ: いまの絵を払った向きへ滑らせて消し、次の絵に切り替える */
  const go = useCallback(
    (dir: -1 | 1) => {
      if (closing.current || sliding.current || !onNavigate || !position) return;
      if (position.index + dir < 0 || position.index + dir >= position.count) return;
      const frame = frameRef.current;
      enterFrom.current = dir;
      if (!frame || prefersReducedMotion()) {
        onNavigate(dir);
        return;
      }
      sliding.current = true;
      const cs = getComputedStyle(frame);
      const from = cs.transform === "none" ? REST : cs.transform;
      frame.getAnimations().forEach((a) => a.cancel());
      frame.style.transform = "";
      const anim = frame.animate(
        [
          { transform: from, opacity: 1 },
          { transform: `translate(${-dir * side * 0.6}px, 0px) scale(0.92)`, opacity: 0 },
        ],
        { duration: SLIDE_OUT_MS, easing: "ease-in", fill: "forwards" }
      );
      anim.onfinish = () => onNavigate(dir);
    },
    [onNavigate, position, side]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, go]);

  /** 上下のスワイプ中: 絵を指に合わせて動かし、上下に離れるほど小さく、背景を薄くする */
  const followY = (dx: number, dy: number) => {
    const p = Math.min(1, Math.abs(dy) / (window.innerHeight * 0.5));
    if (frameRef.current) frameRef.current.style.transform = `translate(${dx * 0.3}px, ${dy}px) scale(${1 - p * 0.3})`;
    if (backRef.current) backRef.current.style.opacity = String(1 - p * 0.85);
    if (infoRef.current) infoRef.current.style.opacity = String(Math.max(0, 1 - p * 3));
  };

  /** 左右のスワイプ中: 絵を横に動かす（前後の絵がない側は、引っぱっても少ししか動かない） */
  const followX = (dx: number) => {
    const x = canGo(dx < 0 ? 1 : -1) ? dx : dx * 0.25;
    if (frameRef.current) frameRef.current.style.transform = `translate(${x}px, 0px) scale(1)`;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (closing.current || sliding.current || drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    // 左右のボタンは、そのボタンの操作にまかせる
    if ((e.target as Element).closest("button")) return;
    // 開く動き・戻る動きの途中でつかんだら、その位置から動かす
    for (const el of [frameRef.current, backRef.current, infoRef.current]) {
      if (!el) continue;
      const cs = getComputedStyle(el);
      const t = cs.transform;
      const o = cs.opacity;
      el.getAnimations().forEach((a) => a.cancel());
      if (el === frameRef.current) el.style.transform = t === "none" ? "" : t;
      else el.style.opacity = o;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, axis: null, samples: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || closing.current) return;
    d.dx = e.clientX - d.x0;
    d.dy = e.clientY - d.y0;
    if (!d.axis) {
      if (Math.hypot(d.dx, d.dy) < TAP_SLOP) return;
      // 動き出しの向きで、左右（切り替え）か上下（閉じる）かを決める。切り替える先がないときは上下だけ
      d.axis = multi && Math.abs(d.dx) > Math.abs(d.dy) ? "x" : "y";
    }
    d.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (d.samples.length > 8) d.samples.shift();
    if (d.axis === "x") followX(d.dx);
    else followY(d.dx, d.dy);
  };

  /** 少しだけ動かして離したら、元の位置・大きさに戻す */
  const snapBack = () => {
    const frame = frameRef.current;
    if (frame) {
      const from = frame.style.transform || REST;
      frame.style.transform = "";
      frame.animate([{ transform: from }, { transform: REST }], { duration: SNAP_BACK_MS, easing: EASE });
    }
    for (const el of [backRef.current, infoRef.current]) {
      if (!el) continue;
      const from = el.style.opacity || "1";
      el.style.opacity = "";
      el.animate([{ opacity: from }, { opacity: 1 }], { duration: SNAP_BACK_MS, easing: "ease-out" });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (closing.current || sliding.current) return;
    if (!d.axis) {
      close();
      return;
    }
    // 離す直前（約0.1秒）の速さ
    const first = d.samples.find((s) => e.timeStamp - s.t <= 100) ?? d.samples[d.samples.length - 1];
    const dt = e.timeStamp - first.t;
    const vx = dt > 0 ? (e.clientX - first.x) / dt : 0;
    const vy = dt > 0 ? (e.clientY - first.y) / dt : 0;
    if (d.axis === "x") {
      // 左へ払ったら次、右へ払ったら前
      const dir: -1 | 1 = (d.dx || vx) < 0 ? 1 : -1;
      if ((Math.abs(d.dx) > SWITCH_PX || Math.abs(vx) > SWITCH_SPEED) && canGo(dir)) go(dir);
      else snapBack();
      return;
    }
    if (Math.abs(d.dy) > DISMISS_PX || Math.abs(vy) > DISMISS_SPEED) close(Math.sign(d.dy || vy));
    else snapBack();
  };

  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    if (!closing.current && !sliding.current) snapBack();
  };

  const arrow =
    "hidden sm:flex absolute top-1/2 -translate-y-1/2 w-11 h-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white text-3xl leading-none cursor-pointer transition-opacity disabled:opacity-0 disabled:pointer-events-none";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className="draw-zoom fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-4 cursor-zoom-out select-none touch-none overscroll-contain"
    >
      <div ref={backRef} aria-hidden className="absolute inset-0 bg-black/85" />
      <div
        ref={frameRef}
        className="relative shrink-0 overflow-hidden bg-white shadow-2xl will-change-transform flex items-center justify-center"
        style={{ width: side, height: side, clipPath: FULL_CLIP }}
      >
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt={title} className="w-full h-full object-contain" draggable={false} />
        ) : (
          <span className="text-sm text-neutral-400">まだ描いていません</span>
        )}
      </div>
      <div ref={infoRef} className="relative flex flex-col items-center gap-1 max-w-[92vw]">
        <p className="font-display text-2xl sm:text-3xl font-extrabold text-gilt text-center leading-tight">{title}</p>
        {lines.map((l, i) => (
          <p key={i} className={`text-center ${i === 0 ? "text-sm text-white/85" : "text-xs text-white/60"}`}>
            {l}
          </p>
        ))}
        {save && image && (
          <button
            type="button"
            onClick={() => void onSave()}
            disabled={!readyBlob || saveState === "saving"}
            className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-gold/50 bg-white/5 hover:bg-white/15 px-4 py-1.5 text-sm font-bold text-gold-2 cursor-pointer disabled:opacity-50 disabled:cursor-default"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
            </svg>
            {saveState === "error" ? "保存できませんでした" : "画像を保存"}
          </button>
        )}
        {multi && (
          <p className="mt-1 text-[11px] text-white/45 tabular-nums">
            {position!.index + 1} / {position!.count}
          </p>
        )}
      </div>
      {multi && (
        <>
          <button type="button" aria-label="前の絵" disabled={!canGo(-1)} onClick={() => go(-1)} className={`${arrow} left-4 sm:left-6`}>
            ‹
          </button>
          <button type="button" aria-label="次の絵" disabled={!canGo(1)} onClick={() => go(1)} className={`${arrow} right-4 sm:right-6`}>
            ›
          </button>
        </>
      )}
    </div>
  );
}
