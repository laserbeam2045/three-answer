/**
 * 絵を保存するための画像（カード）をつくる。絵のまわりに、お題・だれの作品か・AI の答えを文字で入れる。
 * 端末に保存するときは、スマホなら共有シート（「画像を保存」）、パソコンならダウンロードにする
 */

export interface PictureCardText {
  /** 上に大きく出す文字（例: お題「ねこ」） */
  title: string;
  /** 絵の下に出す説明（1要素が1行） */
  lines: string[];
  /** いちばん下に小さく出す文字 */
  footer: string;
}

const W = 720;
const PAD = 36;
const PIC = W - PAD * 2;
const FONT = `"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", Meiryo, sans-serif`;
const BG = "#0e1526";
const GOLD = "#e9c46a";
const INK = "#f3efe4";
const MUTED = "#9aa3b5";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("絵を読み込めませんでした"));
    img.src = src;
  });
}

/** 幅に収まるよう、文字の大きさを下げながら1行で書く */
function fitText(ctx: CanvasRenderingContext2D, text: string, y: number, size: number, weight: string, color: string): void {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 12 && ctx.measureText(text).width > PIC) {
    s -= 2;
    ctx.font = `${weight} ${s}px ${FONT}`;
  }
  ctx.fillStyle = color;
  ctx.fillText(text, W / 2, y);
}

/** 保存用の画像（PNG）をつくる */
export async function buildPictureCard(image: string, text: PictureCardText): Promise<Blob> {
  const img = await loadImage(image);
  const titleH = 92;
  const lineH = 42;
  const H = PAD + titleH + PIC + 28 + text.lines.length * lineH + 44 + PAD;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("画像をつくれませんでした");

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  fitText(ctx, text.title, PAD + titleH / 2 - 6, 46, "800", GOLD);

  // 絵（白地・角丸）
  const top = PAD + titleH;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(PAD, top, PIC, PIC, 18);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, PAD, top, PIC, PIC);
  ctx.restore();

  let y = top + PIC + 28 + lineH / 2;
  for (const [i, line] of text.lines.entries()) {
    fitText(ctx, line, y, i === 0 ? 28 : 24, i === 0 ? "700" : "500", i === 0 ? INK : MUTED);
    y += lineH;
  }
  fitText(ctx, text.footer, H - PAD - 10, 18, "500", MUTED);

  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("画像をつくれませんでした"))), "image/png"));
}

/**
 * 画像を端末に保存する。スマホ（共有シートでファイルを渡せる端末）は共有シートを開き、それ以外はダウンロードする。
 * 共有シートはタップした直後でないと開けないので、blob は前もってつくっておいて渡す
 */
export async function savePictureBlob(blob: Blob, fileName: string): Promise<void> {
  const file = new File([blob], fileName, { type: "image/png" });
  const touch = window.matchMedia?.("(pointer: coarse)").matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      // 自分で閉じたときはそのまま終わる。それ以外はダウンロードを試す
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
