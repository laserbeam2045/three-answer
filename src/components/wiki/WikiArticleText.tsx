"use client";

import { useEffect, useRef } from "react";
import type { WikiToken } from "@/lib/types";

/** 黒塗り（リンクは青）。1文字ずつのマスに分けて、何文字あるか分かるようにする */
function Cells({ n, link = false }: { n: number; link?: boolean }) {
  return (
    <span className={`wiki-cells ${link ? "wiki-cells-link" : ""}`} role="img" aria-label={`${link ? "リンク " : ""}${n}文字`}>
      {Array.from({ length: n }, (_, j) => (
        <span key={j} className="wiki-cell" />
      ))}
    </span>
  );
}

/**
 * 記事の文章を、紙のような面に表示する。
 * - 句読点などはいつも見える。リンクでない文字は黒、まだ公開されていないリンクは青の黒塗り（1文字ずつのマス）
 *   （刺す側には全文が見え、まだ公開されていないリンクを選べる）
 * - 公開されたリンクは青い字で、公開した順の番号つき。最後に公開したものは赤地に「最新」の札をつけて目立たせる
 * - followLast のときは、新しく公開されたリンクが画面の外にあれば、そこまでスクロールする
 */
export default function WikiArticleText({
  tokens,
  lastLink = null,
  selected = null,
  onPick,
  showBy = false,
  followLast = false,
}: {
  tokens: WikiToken[];
  lastLink?: number | null;
  /** 刺す側が選んでいるリンク */
  selected?: number | null;
  /** 刺す側の番のとき、まだ公開されていないリンクを選べる */
  onPick?: (link: number) => void;
  /** 公開した人の名前を出す（答え合わせ） */
  showBy?: boolean;
  /** 新しく公開されたリンクが見えるようにスクロールする（出題中） */
  followLast?: boolean;
}) {
  const lastRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!followLast || lastLink === null) return;
    const el = lastRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // 上の見出し・下の固定ボタンに隠れる位置も「見えていない」とみなす
    if (rect.top < 64 || rect.bottom > window.innerHeight - 96) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
    }
  }, [followLast, lastLink]);

  return (
    <div className="wiki-paper rounded-lg px-3.5 py-3 sm:px-6 sm:py-5 text-[15px] sm:text-[17px] leading-[2] whitespace-pre-wrap break-all">
      {tokens.map((tk, k) => {
        if (tk.k === "p") return <span key={k}>{tk.t}</span>;
        if (tk.k === "m") {
          return tk.t !== undefined ? (
            <span key={k} className="text-card-ink/85">
              {tk.t}
            </span>
          ) : (
            <Cells key={k} n={tk.n} />
          );
        }
        const open = tk.by !== undefined;
        if (open) {
          return (
            <span
              key={k}
              ref={tk.i === lastLink ? lastRef : undefined}
              className={tk.i === lastLink ? "wiki-last" : "wiki-open"}
              title={tk.by ? `${tk.by}さんが公開` : undefined}
            >
              {tk.t}
              <sup className="wiki-order">
                {tk.order}
                {showBy && tk.by ? ` ${tk.by}` : ""}
              </sup>
            </span>
          );
        }
        if (tk.t === undefined) {
          return (
            <Cells key={k} n={tk.n} link />
          );
        }
        if (onPick) {
          return (
            <button
              key={k}
              type="button"
              onClick={() => onPick(tk.i)}
              className={`wiki-link wiki-pick ${selected === tk.i ? "wiki-selected" : ""}`}
            >
              {tk.t}
            </button>
          );
        }
        return (
          <span key={k} className="wiki-link">
            {tk.t}
          </span>
        );
      })}
    </div>
  );
}
