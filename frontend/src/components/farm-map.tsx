"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, FeatureCollection, Geometry, LineString, Polygon } from "geojson";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, ImageSource, StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { GroundScan, SamplePoint } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Segmented } from "./ui/misc";

maplibregl.setWorkerUrl("/map/maplibre-gl-worker.mjs");  // copied there by scripts/copy-map-worker.mjs

type LL = [number, number];
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const BLANK: StyleSpecification = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#e9e6d6" } }] };
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
// sharp aerial photos (about 0.5 m a pixel in most of India), free to view without an account
const SAT = { type: "raster" as const, tileSize: 256, maxzoom: 19, tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
  attribution: 'Imagery &copy; <a href="https://www.esri.com">Esri</a>, Maxar, Earthstar Geographics' };
const NAMES = { type: "raster" as const, tileSize: 256, maxzoom: 19, tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`] };
const feat = (geometry: Geometry, properties = {}): Feature => ({ type: "Feature", geometry, properties });
const KIND = { priority: "bg-warn text-white", comparison: "bg-emerald text-white", representative: "bg-paper text-ink" } as const;

export type MapProps = {
  boundary?: Polygon | null; className?: string; label: string;
  image?: { url: string; corners: LL[] } | null; opacity?: number; smooth?: boolean;
  points?: SamplePoint[]; selected?: string | null; onSelect?: (id: string) => void; route?: LineString | null;
  scans?: GroundScan[]; onScan?: (id: string) => void;
  surface?: FeatureCollection<Polygon, { value: number | null; uncertainty: number }> | null;
  ring?: LL[]; onRing?: (r: LL[]) => void; focus?: LL | null;
  pin?: LL | null; onPick?: (p: LL) => void;
};

export function FarmMap(p: MapProps) {
  const { t } = useI18n();
  const el = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [base, setBase] = useState<"map" | "sat">(p.boundary ? "sat" : "map");
  const [failed, setFailed] = useState(false);
  const live = useRef(p);
  live.current = p;
  const drawing = Boolean(p.onRing), picking = Boolean(p.onPick);

  useEffect(() => {
    let m: maplibregl.Map | null = null, gone = false;
    (async () => {
      const style = await fetch(STYLE).then((r) => (r.ok ? (r.json() as Promise<StyleSpecification>) : BLANK)).catch(() => BLANK);
      if (gone || !el.current) return;
      const b = live.current.boundary?.coordinates[0] as LL[] | undefined;
      try {
        m = new maplibregl.Map({ container: el.current, style, center: [78.5, 20.5], zoom: 3.6, maxZoom: 19.5, bounds: b ? bounds(b) : undefined, fitBoundsOptions: { padding: 48, maxZoom: 18 }, attributionControl: { compact: true }, cooperativeGestures: !live.current.onRing && matchMedia("(pointer: coarse)").matches });
      } catch { setFailed(true); return; }  // no WebGL
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      m.addControl(new maplibregl.ScaleControl({ maxWidth: 110 }), "bottom-left");
      m.on("load", () => {
        if (!m || gone) return;
        m.addSource("sat", SAT);
        m.addSource("names", NAMES);
        const shown = live.current.boundary ? "visible" : "none";
        m.addLayer({ id: "sat", type: "raster", source: "sat", layout: { visibility: shown }, paint: { "raster-fade-duration": 150 } });
        m.addLayer({ id: "names", type: "raster", source: "names", layout: { visibility: shown } });
        for (const s of ["farm", "surface", "route", "draw"]) m.addSource(s, { type: "geojson", data: EMPTY });
        m.addLayer({ id: "surface", type: "fill", source: "surface", filter: ["!=", ["get", "value"], null], paint: { "fill-color": ["interpolate", ["linear"], ["to-number", ["get", "value"], 0], 0, "#fff3d6", 0.5, "#e08a3c", 1, "#8a1c2b"], "fill-opacity": ["-", 0.78, ["*", 0.5, ["get", "uncertainty"]]] } });
        m.addLayer({ id: "unobserved", type: "fill", source: "surface", filter: ["==", ["get", "value"], null], paint: { "fill-color": "#6b7280", "fill-opacity": 0.22 } });
        m.addLayer({ id: "farm-case", type: "line", source: "farm", paint: { "line-color": "#fdfcf7", "line-width": 5 } });
        m.addLayer({ id: "farm-line", type: "line", source: "farm", paint: { "line-color": "#0f3a2b", "line-width": 2.5 } });
        m.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round" }, paint: { "line-color": "#1c2621", "line-width": 2.5, "line-dasharray": [0.5, 2] } });
        m.addLayer({ id: "draw-fill", type: "fill", source: "draw", paint: { "fill-color": "#12805c", "fill-opacity": 0.25 } });
        m.addLayer({ id: "draw-line", type: "line", source: "draw", paint: { "line-color": "#0f3a2b", "line-width": 3 } });
        m.on("click", (e) => { const q = live.current; q.onRing?.([...(q.ring ?? []), [e.lngLat.lng, e.lngLat.lat]]); const at = e.lngLat.wrap(); q.onPick?.([at.lng, at.lat]); });
        el.current?.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show");  // credits stay behind the (i) button
        setMap(m);
      });
    })();
    return () => { gone = true; m?.remove(); setMap(null); };
  }, []);

  useEffect(() => { for (const l of ["sat", "names"]) map?.setLayoutProperty(l, "visibility", base === "sat" ? "visible" : "none"); }, [map, base]);
  useEffect(() => {
    if (!map) return;
    (map.getSource("farm") as GeoJSONSource).setData(p.boundary && !drawing ? feat(p.boundary) : EMPTY);
    const r = p.boundary?.coordinates[0] as LL[] | undefined;
    if (r && !live.current.pin) map.fitBounds(bounds(r), { padding: 48, maxZoom: 18, duration: 0 });
  }, [map, p.boundary, drawing]);
  useEffect(() => { if (map && p.focus) map.flyTo({ center: p.focus, zoom: 16, duration: 800 }); }, [map, p.focus]);

  useEffect(() => {  // the point the user asked about
    if (!map || !p.pin) return;
    const m = new maplibregl.Marker({ color: "#a3322f" }).setLngLat(p.pin).addTo(map);
    m.getElement().style.pointerEvents = "none";
    if (map.getZoom() < 13 || !map.getBounds().contains(p.pin)) map.flyTo({ center: p.pin, zoom: Math.max(14.5, map.getZoom()), duration: 900 });
    return () => { m.remove(); };
  }, [map, p.pin]);

  useEffect(() => {  // satellite layer, drawn with its real pixels
    if (!map) return;
    const src = map.getSource("index") as ImageSource | undefined;
    if (!p.image) { if (src) { map.removeLayer("index"); map.removeSource("index"); } return; }
    const c = p.image.corners as [LL, LL, LL, LL];
    if (src) src.updateImage({ url: p.image.url, coordinates: c });
    else {
      map.addSource("index", { type: "image", url: p.image.url, coordinates: c });
      map.addLayer({ id: "index", type: "raster", source: "index", paint: { "raster-resampling": live.current.smooth ? "linear" : "nearest", "raster-fade-duration": 0, "raster-opacity": live.current.opacity ?? 0.85 } }, "surface");
    }
  }, [map, p.image]);
  useEffect(() => { if (map?.getLayer("index")) map.setPaintProperty("index", "raster-opacity", p.opacity ?? 0.85); }, [map, p.opacity]);
  useEffect(() => { (map?.getSource("route") as GeoJSONSource | undefined)?.setData(p.route ? feat(p.route) : EMPTY); }, [map, p.route]);
  useEffect(() => { (map?.getSource("surface") as GeoJSONSource | undefined)?.setData(p.surface ?? EMPTY); }, [map, p.surface]);

  useEffect(() => {  // inspection stops
    if (!map || !p.points) return;
    const ms = p.points.map((s) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = s.completed_at ? "✓" : String(s.visit_order);
      b.setAttribute("aria-label", `${t("d.stop", { n: s.visit_order })}: ${t(`m.k.${s.kind}`)}${s.completed_at ? `, ${t("m.done")}` : ""}`);
      b.className = cn("grid size-9 place-items-center rounded-full border-2 border-paper font-semibold shadow-md shadow-ink/40", KIND[s.kind], s.completed_at && "opacity-70", s.id === p.selected && "outline-3 outline-offset-1 outline-ink");
      b.onclick = (e) => { e.stopPropagation(); live.current.onSelect?.(s.id); };
      return new maplibregl.Marker({ element: b }).setLngLat([s.lon, s.lat]).addTo(map);
    });
    return () => ms.forEach((m) => m.remove());
  }, [map, p.points, p.selected, t]);

  useEffect(() => {  // scans: shape differs as well as colour
    if (!map || !p.scans) return;
    const ms = p.scans.map((s) => {
      const k = s.diseases.length ? "diseased" : s.healthy ? "healthy" : "unsure";
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", t(`m.${k}`));
      b.title = t(`m.${k}`);
      b.className = "grid size-8 place-items-center";
      b.innerHTML = `<span class="${{ diseased: "size-4 rotate-45 bg-danger", healthy: "size-4 rounded-full bg-emerald", unsure: "size-4 rounded-full border-4 border-muted bg-paper" }[k]} block outline-2 outline-paper"></span>`;
      b.onclick = (e) => { e.stopPropagation(); live.current.onScan?.(s.id); };
      return new maplibregl.Marker({ element: b }).setLngLat([s.lon, s.lat]).addTo(map);
    });
    return () => ms.forEach((m) => m.remove());
  }, [map, p.scans, t]);

  useEffect(() => {  // boundary drawing
    if (!map) return;
    const r = p.ring ?? [];
    const src = map.getSource("draw") as GeoJSONSource;
    const show = (q: LL[]) => src.setData(q.length > 2 ? feat({ type: "Polygon", coordinates: [[...q, q[0]]] }) : q.length === 2 ? feat({ type: "LineString", coordinates: q }) : EMPTY);
    show(r);
    const ms = r.map((c, i) => {
      const d = document.createElement("div");
      d.className = "size-5 rounded-full border-[3px] border-forest bg-paper shadow shadow-ink/50 cursor-grab";
      d.addEventListener("click", (e) => e.stopPropagation());
      const m = new maplibregl.Marker({ element: d, draggable: true }).setLngLat(c).addTo(map);
      const now = () => r.map((x, j) => (j === i ? ([m.getLngLat().lng, m.getLngLat().lat] as LL) : x));
      m.on("drag", () => show(now()));
      m.on("dragend", () => live.current.onRing?.(now()));
      return m;
    });
    map.getCanvas().style.cursor = drawing || picking ? "crosshair" : "";
    return () => ms.forEach((m) => m.remove());
  }, [map, p.ring, drawing, picking]);

  return (
    <div className={cn("relative h-[26rem] overflow-hidden rounded-field border border-line bg-[#e9e6d6]", p.className)}>
      <div ref={el} role="region" aria-label={p.label} className="size-full" />
      {failed && <p className="absolute inset-0 grid place-items-center p-6 text-center text-muted">WebGL is not available in this browser, so the map cannot be shown.</p>}
      <Segmented className="absolute top-2 left-2 z-10 shadow" label={t("m.layers")} value={base} onChange={setBase} options={[{ id: "map", label: t("fm.map") }, { id: "sat", label: t("fm.satellite") }]} />
    </div>
  );
}

function bounds(r: LL[]): [LL, LL] {
  const x = r.map((c) => c[0]), y = r.map((c) => c[1]);
  return [[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]];
}
