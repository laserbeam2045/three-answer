"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * 絵を大きく見る（ファイブボンバーの写真の拡大と同じ操作）。
 * 元の絵の位置から広がって開き、タップ・上下へのスワイプ・Esc で閉じる。スワイプ中は絵が指についてきて、
 * 少しだけ動かして離したら元に戻る。閉じるときは元の絵の位置へ縮んで収まる
 */

const OPEN_MS = 340;
const CLOSE_MS = 300;
const SNAP_BACK_MS = 220;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** 元の絵（rounded-md）と大きい絵（rounded-xl）の角の丸み */
const THUMB_RADIUS = 6;
const FRAME_RADIUS = 12;
/** これより上下に動かすか、これより速く払ったら閉じる */
const DISMISS_PX = 90;
const DISMISS_SPEED = 0.6; // px/ms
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
  image,
  title,
  caption,
  getOrigin,
  onClose,
}: {
  image: string | null;
  title: string;
  caption?: string;
  /** 元の絵の要素（開く・閉じる動きの起点。見つからないときは、その場で拡大・縮小する） */
  getOrigin: () => HTMLElement | null;
  onClose: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const drag = useRef<{ id: number; x0: number; y0: number; dy: number; moved: boolean; samples: { y: number; t: number }[] } | null>(null);
  const [side, setSide] = useState(fitSide);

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
      const from: Keyframe = { transform: cs.transform === "none" ? REST : cs.transform, clipPath: cs.clipPath };
      const rest = restRect();
      frame.getAnimations().forEach((a) => a.cancel());
      const thumb = getOrigin()?.getBoundingClientRect();
      const to: Keyframe =
        thumb && onScreen(thumb)
          ? thumbPose(thumb, rest, side)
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  /** スワイプ中: 絵を指に合わせて動かし、上下に離れるほど小さく、背景を薄くする */
  const follow = (dx: number, dy: number) => {
    const p = Math.min(1, Math.abs(dy) / (window.innerHeight * 0.5));
    if (frameRef.current) frameRef.current.style.transform = `translate(${dx}px, ${dy}px) scale(${1 - p * 0.3})`;
    if (backRef.current) backRef.current.style.opacity = String(1 - p * 0.85);
    if (infoRef.current) infoRef.current.style.opacity = String(Math.max(0, 1 - p * 3));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (closing.current || drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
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
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dy: 0, moved: false, samples: [{ y: e.clientY, t: e.timeStamp }] };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || closing.current) return;
    const dx = e.clientX - d.x0;
    d.dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, d.dy) < TAP_SLOP) return;
    d.moved = true;
    d.samples.push({ y: e.clientY, t: e.timeStamp });
    if (d.samples.length > 8) d.samples.shift();
    follow(dx, d.dy);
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
    if (closing.current) return;
    if (!d.moved) {
      close();
      return;
    }
    // 離す直前（約0.1秒）の上下の速さ
    const first = d.samples.find((s) => e.timeStamp - s.t <= 100) ?? d.samples[d.samples.length - 1];
    const speed = e.timeStamp > first.t ? (e.clientY - first.y) / (e.timeStamp - first.t) : 0;
    if (Math.abs(d.dy) > DISMISS_PX || Math.abs(speed) > DISMISS_SPEED) close(Math.sign(d.dy || speed));
    else snapBack();
  };

  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    if (!closing.current) snapBack();
  };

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
      <div ref={backRef} aria-hidden className="absolute inset-0 bg-black/80" />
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
      <div ref={infoRef} className="relative flex flex-col items-center gap-1">
        <p className="font-display text-xl sm:text-2xl font-extrabold text-gilt text-center">{title}</p>
        {caption && <p className="text-sm text-white/80 text-center">{caption}</p>}
        <p className="text-[10px] text-white/50">上下にスワイプかタップで閉じる</p>
      </div>
    </div>
  );
}
