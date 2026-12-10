"use client";

import { useEffect } from "react";

/** 絵を画面いっぱいに拡大して見せる。背景か ✕ をタップ（Esc）で閉じる */
export default function PictureZoom({
  image,
  title,
  caption,
  onClose,
}: {
  image: string | null;
  title: string;
  caption?: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="draw-zoom fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-4 select-none"
    >
      <p className="font-display text-xl sm:text-2xl font-extrabold text-gilt text-center">{title}</p>
      <div className="pop-in w-[min(92vw,70dvh,36rem)] aspect-square rounded-xl bg-white overflow-hidden flex items-center justify-center shadow-2xl">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt={title} className="w-full h-full object-contain" draggable={false} />
        ) : (
          <span className="text-sm text-neutral-400">まだ描いていません</span>
        )}
      </div>
      {caption && <p className="text-sm text-ink text-center">{caption}</p>}
      <button type="button" onClick={onClose} className="btn-ghost px-6 py-1.5 text-sm" aria-label="閉じる">
        ✕ 閉じる
      </button>
    </div>
  );
}
