"use client";

import type { WikiToken } from "@/lib/types";

/**
 * 記事の文章を、紙のような面に表示する。
 * - 句読点などはいつも見える。リンクでない文字は黒、まだ公開されていないリンクは青の黒塗り
 *   （刺す側には全文が見え、まだ公開されていないリンクを選べる）
 * - 公開されたリンクは青い字で、公開した順の番号つき。最後に公開したものは光らせる
 */
export default function WikiArticleText({
  tokens,
  lastLink = null,
  selected = null,
  onPick,
  showBy = false,
}: {
  tokens: WikiToken[];
  lastLink?: number | null;
  /** 刺す側が選んでいるリンク */
  selected?: number | null;
  /** 刺す側の番のとき、まだ公開されていないリンクを選べる */
  onPick?: (link: number) => void;
  /** 公開した人の名前を出す（答え合わせ） */
  showBy?: boolean;
}) {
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
            <span key={k} className="wiki-ink" aria-label={`${tk.n}文字`}>
              {"■".repeat(tk.n)}
            </span>
          );
        }
        const open = tk.by !== undefined;
        if (open) {
          return (
            <span key={k} className={`wiki-open ${tk.i === lastLink ? "wiki-last" : ""}`} title={tk.by ? `${tk.by}さんが公開` : undefined}>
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
            <span key={k} className="wiki-ink wiki-ink-link" aria-label={`リンク ${tk.n}文字`}>
              {"■".repeat(tk.n)}
            </span>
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
