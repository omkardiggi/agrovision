"use client";
import { Columns2, Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ApiError, apiBlob, media } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { Region, ScanImage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Check } from "./ui/form";
import { ErrorNote } from "./ui/misc";

/** Status is shown by line style and number as well as colour. */
const look = (r: Region) => (r.status === "uncertain" ? { stroke: "#fbbf24", dash: [10, 7] } : { stroke: r.healthy ? "#8fd19e" : "#ff6b6b", dash: null });
const START = { z: 1, x: 0, y: 0 };

/** Zoomable photo with boxes and the predicted lesion mask on top. Both come from the stored result. */
export function ScanViewer({ scanId, image, active, onActive }: { scanId: string; image: ScanImage; active: number | null; onActive: (id: number | null) => void }) {
  const { t } = useI18n();
  const regions = image.report?.regions ?? [];
  const [boxes, setBoxes] = useState(true);
  const [mask, setMask] = useState(true);
  const [opacity, setOpacity] = useState(50);
  const [compare, setCompare] = useState(false);
  const [split, setSplit] = useState(50);
  const [view, setView] = useState(START);
  const [cam, setCam] = useState<{ url?: string; busy?: boolean; error?: ApiError } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const dragged = useRef(0);
  useEffect(() => () => { if (cam?.url) URL.revokeObjectURL(cam.url); }, [cam]);

  const clamp = (v: typeof START) => {
    const r = frame.current?.getBoundingClientRect(), z = Math.min(8, Math.max(1, v.z));
    const mx = ((r?.width ?? 0) * (z - 1)) / 2, my = ((r?.height ?? 0) * (z - 1)) / 2;
    return { z, x: Math.min(mx, Math.max(-mx, v.x)), y: Math.min(my, Math.max(-my, v.y)) };
  };
  const zoom = (f: number) => setView((v) => clamp({ z: v.z * f, x: v.x * f, y: v.y * f }));
  const spread = () => { const [a, b] = [...pointers.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const down = (e: PointerEvent) => { if (!pointers.current.size) dragged.current = 0; pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
  const move = (e: PointerEvent) => {
    const old = pointers.current.get(e.pointerId);
    if (!old || compare) return;
    const two = pointers.current.size === 2, d = two ? spread() : 0;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged.current += Math.abs(e.clientX - old.x) + Math.abs(e.clientY - old.y);
    if (two) { if (d > 0) zoom(spread() / d); }
    else setView((v) => clamp({ ...v, x: v.x + e.clientX - old.x, y: v.y + e.clientY - old.y }));
  };
  const up = (e: PointerEvent) => { pointers.current.delete(e.pointerId); };

  const classifierLabel = regions.find((r) => r.id === active)?.classifier_label ?? image.report?.image_classification?.label;
  const toggleCam = async () => {
    if (cam?.url) return setCam(null);
    setCam({ busy: true });
    try { setCam({ url: URL.createObjectURL(await apiBlob(`/scans/${scanId}/images/${image.id}/gradcam?label=${encodeURIComponent(classifierLabel!)}`)) }); }
    catch (e) { setCam({ error: e instanceof ApiError ? e : new ApiError(0, "unknown", String(e)) }); }
  };
  const ratio = image.width / image.height, u = Math.max(image.width, image.height) / 700 / Math.sqrt(view.z);
  const tag = "absolute top-2 rounded-[3px] bg-forest-deep/80 px-2 py-0.5 text-sm text-ivory";
  return (
    <div>
      <div ref={frame} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
        className={cn("relative mx-auto overflow-hidden rounded-field bg-ink", view.z > 1 && "cursor-grab")} style={{ aspectRatio: ratio, maxWidth: `calc(70vh * ${ratio})`, touchAction: view.z > 1 ? "none" : "pan-y" }}>
        <div className="absolute inset-0" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          <img src={media(image.original_url)} alt={t("s.photo", { n: image.position + 1 })} draggable={false} className="block size-full select-none" />
          {cam?.url ? <img src={cam.url} alt={t("s.gradcam")} className="absolute inset-0 size-full" /> : (
            <div className="absolute inset-0" style={compare ? { clipPath: `inset(0 0 0 ${split}%)` } : undefined}>
              {mask && image.mask_url && <img src={media(image.mask_url)} alt="" className="pointer-events-none absolute inset-0 size-full" style={{ opacity: opacity / 100 }} />}
              {boxes && <svg viewBox={`0 0 ${image.width} ${image.height}`} className="absolute inset-0 size-full">{regions.map((r, i) => {
                const [x, y, x2, y2] = r.box, s = look(r), on = active === r.id, box = { x, y, width: x2 - x, height: y2 - y };
                return (
                  <g key={r.id} onClick={() => dragged.current < 6 && onActive(on ? null : r.id)} className="cursor-pointer">
                    <rect {...box} fill={on ? "#ffffff22" : "transparent"} stroke="#0a271d" strokeWidth={5 * u} />
                    <rect {...box} fill="none" stroke={s.stroke} strokeWidth={(on ? 4 : 2.5) * u} strokeDasharray={s.dash?.map((d) => d * u).join(" ")} />
                    <rect x={x} y={y} width={26 * u} height={22 * u} fill={s.stroke} />
                    <text x={x + 13 * u} y={y + 16.5 * u} fontSize={17 * u} fontWeight={700} textAnchor="middle" fill="#0a271d">{i + 1}</text>
                  </g>
                );
              })}</svg>}
            </div>
          )}
        </div>
        {compare && !cam?.url && <>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-ivory" style={{ left: `${split}%` }} />
          <span className={cn(tag, "left-2")}>{t("s.original")}</span><span className={cn(tag, "right-2")}>{t("s.annotated")}</span>
          <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(+e.target.value)} aria-label={t("s.compare")} className="absolute inset-0 size-full cursor-ew-resize opacity-0" />
        </>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Check label={t("s.boxes")} checked={boxes} disabled={!!cam?.url} onChange={(e) => setBoxes(e.target.checked)} />
        {image.mask_url && <>
          <Check label={t("s.mask")} checked={mask} disabled={!!cam?.url} onChange={(e) => setMask(e.target.checked)} />
          <label className="flex items-center gap-2"><span className="text-[15px]">{t("s.opacity")}</span><input type="range" min={10} max={100} value={opacity} disabled={!mask || !!cam?.url} onChange={(e) => setOpacity(+e.target.value)} className="w-28 accent-emerald" /></label>
        </>}
        <div className="ml-auto flex gap-1">
          <Button variant={compare ? "primary" : "ghost"} size="sm" aria-pressed={compare} onClick={() => { setCompare(!compare); setView(START); }}><Columns2 aria-hidden />{t("s.compare")}</Button>
          <Button variant="ghost" size="sm" aria-label={t("s.zoom_out")} disabled={view.z <= 1} onClick={() => zoom(1 / 1.5)}><Minus aria-hidden /></Button>
          <Button variant="ghost" size="sm" aria-label={t("s.zoom_in")} disabled={view.z >= 8 || compare} onClick={() => zoom(1.5)}><Plus aria-hidden /></Button>
          <Button variant="ghost" size="sm" aria-label={t("s.reset")} onClick={() => setView(START)}><RotateCcw aria-hidden /></Button>
        </div>
      </div>
      {classifierLabel && image.report?.models.classification && (
        <div className="mt-2">
          <Button variant="outline" size="sm" aria-pressed={Boolean(cam?.url)} busy={cam?.busy} onClick={toggleCam}>{t("s.gradcam")}</Button>
          {cam?.url && <p className="mt-2 max-w-prose text-[15px] text-muted">{t("s.gradcam_note")}</p>}
          {cam?.error && <ErrorNote className="mt-2" error={cam.error} />}
        </div>
      )}
    </div>
  );
}
