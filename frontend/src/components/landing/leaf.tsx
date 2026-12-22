"use client";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";

const W = 480, H = 360;
const SPOTS = [[190, 150, 1], [262, 206, 1.25], [306, 138, 0.8], [150, 214, 0.7], [232, 118, 0.6], [346, 190, 0.75], [214, 246, 0.65], [292, 250, 0.55], [122, 170, 0.45]];

function leaf(c: CanvasRenderingContext2D) {
  c.beginPath();
  c.moveTo(58, 204);
  c.bezierCurveTo(96, 92, 214, 38, 428, 92);
  c.bezierCurveTo(416, 226, 300, 330, 58, 204);
  c.closePath();
}
function spots(c: CanvasRenderingContext2D, size: number) {
  c.beginPath();
  for (const [x, y, k] of SPOTS) { const r = size * k; if (r > 0.5) { c.moveTo(x + r, y); c.ellipse(x, y, r, r * 0.8, x, 0, Math.PI * 2); } }
}
/** Counts the pixels of the drawing: spots on the leaf, the leaf, and the whole picture. */
function count(size: number) {
  const k = document.createElement("canvas");
  k.width = W; k.height = H;
  const c = k.getContext("2d", { willReadFrequently: true })!;
  c.fillStyle = "#0f0"; leaf(c); c.fill();
  c.globalCompositeOperation = "source-atop"; c.fillStyle = "#f00"; spots(c, size); c.fill();
  const d = c.getImageData(0, 0, W, H).data;
  let plant = 0, sick = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127) { plant++; if (d[i] > 127) sick++; }
  return { leaf: (sick / plant) * 100, picture: (sick / (W * H)) * 100 };
}

export function LeafDemo() {
  const { t } = useI18n();
  const [size, setSize] = useState(22);
  const [n, setN] = useState({ leaf: 0, picture: 0 });
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.fillStyle = "#c9b58d"; c.fillRect(0, 0, W, H);
    c.fillStyle = "#b9a276";
    for (let i = 0; i < 60; i++) c.fillRect((i * 83) % W, (i * 137) % H, 14 + (i % 4) * 8, 3);
    c.save();
    leaf(c); c.fillStyle = "#2f8f52"; c.fill(); c.clip();
    c.strokeStyle = "#7cc48a"; c.lineWidth = 3;
    c.beginPath(); c.moveTo(58, 204); c.quadraticCurveTo(230, 176, 428, 92); c.stroke();
    c.lineWidth = 1.5;
    for (let i = 1; i < 8; i++) { const x = 60 + i * 44, y = 204 - i * i * 1.35 - i * 3; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 46, y - 74); c.moveTo(x, y); c.lineTo(x + 58, y + 66); c.stroke(); }
    spots(c, size); c.fillStyle = "#6b3d1b"; c.fill(); c.strokeStyle = "#d9b23c"; c.lineWidth = 3.5; c.stroke();
    c.restore();
    setN(count(size));
  }, [size]);
  return (
    <figure className="grid gap-5 md:grid-cols-[1.25fr_1fr] md:items-center">
      <canvas ref={ref} width={W * 2} height={H * 2} role="img" aria-label={t("l.sev.note")} className="w-full rounded-field" />
      <figcaption className="grid gap-4">
        <p className="tabular"><span className="block text-6xl leading-none font-semibold">{n.leaf.toFixed(0)}%</span><span className="text-xl">{t("l.sev.leaf")}</span></p>
        <p className="tabular text-muted line-through decoration-danger/60">{n.picture.toFixed(0)}% {t("l.sev.picture")}</p>
        <label className="grid gap-1"><span>{t("l.sev.slider")}</span><input type="range" min={0} max={46} value={size} onChange={(e) => setSize(+e.target.value)} className="w-full accent-emerald" /></label>
        <p className="text-sm text-muted">{t("l.sev.note")}</p>
      </figcaption>
    </figure>
  );
}
