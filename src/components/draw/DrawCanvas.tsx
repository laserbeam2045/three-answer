"use client";

import { useEffect, useRef } from "react";
import { DRAW_IMAGE_SIZE } from "@/lib/draw/constants";

/** 1本の線（点は 0〜1 の割合。キャンバスの大きさが変わっても同じ形になる） */
export type Stroke = [number, number][];

/** 線の太さ（キャンバスの幅に対する割合） */
const LINE_WIDTH = 0.022;
/** 画面に描くときの解像度 */
const VIEW_SIZE = 640;

function paint(ctx: CanvasRenderingContext2D, strokes: readonly Stroke[], size: number): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#111";
  ctx.fillStyle = "#111";
  ctx.lineWidth = LINE_WIDTH * size;
  for (const s of strokes) {
    if (s.length === 0) continue;
    if (s.length === 1) {
      ctx.beginPath();
      ctx.arc(s[0][0] * size, s[0][1] * size, (LINE_WIDTH * size) / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    // 点と点の中間を通る曲線でつなぎ、指の動きの細かいカクつきをならす
    ctx.beginPath();
    ctx.moveTo(s[0][0] * size, s[0][1] * size);
    for (let i = 1; i < s.length - 1; i++) {
      const mx = ((s[i][0] + s[i + 1][0]) / 2) * size;
      const my = ((s[i][1] + s[i + 1][1]) / 2) * size;
      ctx.quadraticCurveTo(s[i][0] * size, s[i][1] * size, mx, my);
    }
    const last = s[s.length - 1];
    ctx.lineTo(last[0] * size, last[1] * size);
    ctx.stroke();
  }
}

/** AI に見せる絵（白地に黒い線の PNG の data URL）。何も描いていなければ null */
export function strokesToDataUrl(strokes: readonly Stroke[], size = DRAW_IMAGE_SIZE): string | null {
  if (strokes.length === 0) return null;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, size, size);
  paint(ctx, strokes, size);
  return c.toDataURL("image/png");
}

/**
 * 指・マウスで描くキャンバス。線を1本描き終える（指を離す）たびに onStroke が呼ばれる。
 * 描いた線は親が持つ（取り消し・全部消すは親が strokes を変える）
 */
export default function DrawCanvas({
  strokes,
  onStroke,
  disabled,
}: {
  strokes: readonly Stroke[];
  onStroke: (stroke: Stroke) => void;
  disabled?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentRef = useRef<Stroke | null>(null);
  const pointerRef = useRef<number | null>(null);

  const redraw = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    paint(ctx, currentRef.current ? [...strokes, currentRef.current] : strokes, c.width);
  };

  useEffect(redraw);

  const pointOf = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
  };

  const finish = () => {
    const s = currentRef.current;
    currentRef.current = null;
    pointerRef.current = null;
    if (s && s.length > 0) onStroke(s);
  };

  return (
    <canvas
      ref={canvasRef}
      width={VIEW_SIZE}
      height={VIEW_SIZE}
      className={`draw-canvas w-full aspect-square rounded-xl bg-white touch-none select-none ${disabled ? "opacity-60" : "cursor-crosshair"}`}
      onPointerDown={(e) => {
        if (disabled || pointerRef.current !== null) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        pointerRef.current = e.pointerId;
        currentRef.current = [pointOf(e)];
        redraw();
      }}
      onPointerMove={(e) => {
        if (pointerRef.current !== e.pointerId || !currentRef.current) return;
        const events = typeof e.nativeEvent.getCoalescedEvents === "function" ? e.nativeEvent.getCoalescedEvents() : [];
        const pts =
          events.length > 0
            ? events.map((ev) => {
                const r = e.currentTarget.getBoundingClientRect();
                return [
                  Math.round(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * 1000) / 1000,
                  Math.round(Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) * 1000) / 1000,
                ] as [number, number];
              })
            : [pointOf(e)];
        currentRef.current.push(...pts);
        redraw();
      }}
      onPointerUp={(e) => {
        if (pointerRef.current === e.pointerId) finish();
      }}
      onPointerCancel={(e) => {
        if (pointerRef.current === e.pointerId) finish();
      }}
      onContextMenu={(e) => e.preventDefault()}
      aria-label="お絵描きキャンバス"
    />
  );
}
