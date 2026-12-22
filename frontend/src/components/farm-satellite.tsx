"use client";
import { CalendarClock, Cloud, Footprints, MessageSquareText, RefreshCw, Satellite, ScanLine, ShieldAlert, TrendingDown, TrendingUp, MoveRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError, media, useApi } from "@/lib/api";
import { fmtDate, isoDay, num } from "@/lib/format";
import { tr, useI18n } from "@/lib/i18n";
import type { Farm, SatCompare, SatLayer, SatObs, SatView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { OutlookChart, type Outlook } from "./charts";
import { Button } from "./ui/button";
import { Field, Select } from "./ui/form";
import { ErrorNote, Loading, Notice, Panel, PanelTitle, Segmented } from "./ui/misc";
import { FarmMap } from "./farm-map";

const LAYERS: SatLayer[] = ["true_colour", "ndvi", "ndmi"];
// the same colour stops the server paints with (backend/app/services/satellite.py)
const RAMP = {
  ndvi: "linear-gradient(90deg, rgb(247,244,222), rgb(200,224,160) 35%, rgb(91,163,83) 70%, rgb(0,79,42))",
  ndmi: "linear-gradient(90deg, rgb(246,239,225), rgb(190,214,230) 35%, rgb(88,145,196) 70%, rgb(8,56,120))",
  change: "linear-gradient(90deg, rgb(165,15,21), rgb(232,132,108) 30%, rgb(222,222,222) 50%, rgb(120,190,112) 70%, rgb(0,100,40))",
};
const usable = (o: SatObs) => !!o.ndvi && !!o.images.ndvi;
const pct = (v: number, lang: "en" | "hi" | "kn") => `${num(v * 100, lang)}%`;
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`;

export function FarmSatellite({ farm, className }: { farm: Farm; className?: string }) {
  const { t } = useI18n();
  const s = useApi<SatView>(`/farms/${farm.id}/satellite`);
  const [mode, setMode] = useState<"map" | "compare" | "trend">("map");
  const [error, setError] = useState<ApiError | null>(null);
  const working = s.data?.job && (s.data.job.status === "queued" || s.data.job.status === "running");

  // while a search runs, new dates are stored one by one: show them as they come
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => void s.reload(), 5000);
    return () => clearInterval(id);
  }, [working, s]);

  const refresh = async () => {
    setError(null);
    try { await api(`/farms/${farm.id}/satellite/refresh`, { method: "POST" }); await s.reload(); }
    catch (e) { setError(e as ApiError); }
  };
  const obs = s.data?.observations ?? [];
  const clear = obs.filter(usable);

  return (
    <Panel className={cn("min-w-0", className)}>
      <PanelTitle sub={t("sat.sub")} action={obs.length > 0 && <Button size="sm" variant="outline" busy={!!working} onClick={refresh}><RefreshCw aria-hidden />{t("sat.refresh")}</Button>}>
        <span className="inline-flex items-center gap-2"><Satellite className="size-5 text-emerald" aria-hidden />{t("sat.title")}</span>
      </PanelTitle>
      {error && <ErrorNote error={error} className="mb-3" />}
      {s.error && !s.data ? <ErrorNote error={s.error} retry={s.reload} /> : !s.data ? <Loading /> : (
        <>
          {working && <Notice className="mb-3"><span role="status">{t("sat.working")}</span></Notice>}
          {s.data.job?.status === "failed" && !working && <Notice tone="warn" className="mb-3">{t("sat.failed")}</Notice>}
          {!obs.length ? (
            !working && <div className="grid justify-items-start gap-3"><p className="max-w-prose text-muted">{t("sat.empty")}</p><Button size="lg" onClick={refresh}><Satellite aria-hidden />{t("sat.load")}</Button></div>
          ) : (
            <>
              <div role="tablist" aria-label={t("sat.title")} className="mb-4 inline-flex flex-wrap gap-1 rounded-field bg-ivory p-1">
                {(["map", "compare", "trend"] as const).map((m) => (
                  <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
                    className={cn("min-h-10 rounded-[calc(var(--radius-field)-2px)] px-3.5 font-medium text-muted hover:text-ink", mode === m && "bg-paper text-forest shadow-sm")}>{t(`sat.mode.${m}`)}</button>
                ))}
              </div>
              {mode === "map" && <MapView farm={farm} obs={obs} clear={clear} />}
              {mode === "compare" && <CompareView farm={farm} clear={clear} />}
              {mode === "trend" && <TrendView view={s.data} clear={clear} />}
              <p className="mt-4 max-w-prose text-[15px] text-muted">{t("m.stress_note")}</p>
              <p className="mt-1 text-sm text-muted">{t("sat.source", { year: new Date().getFullYear() })}</p>
            </>
          )}
        </>
      )}
    </Panel>
  );
}


// ------------------------------------------------------------------ plain-language summaries
type Part = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw" | "c";
/** Which part of the field a point lies in, as seen on the map (north at the top). */
function partOf(farm: Farm, at?: { lat?: number; lon?: number } | null): Part | null {
  const ring = farm.boundary?.coordinates[0];
  if (!ring?.length || at?.lat == null || at?.lon == null) return null;
  const pts = ring.slice(0, -1);
  const clon = pts.reduce((a, p) => a + p[0], 0) / pts.length, clat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const dx = (at.lon - clon) * 111320 * Math.cos((clat * Math.PI) / 180), dy = (at.lat - clat) * 110540;
  if (Math.hypot(dx, dy) < 0.3 * Math.sqrt(farm.area_m2 / Math.PI)) return "c";
  const parts: Part[] = ["e", "ne", "n", "nw", "w", "sw", "s", "se"];
  return parts[Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) / 45) % 8];
}
const level = (v: number, cuts: number[]) => cuts.filter((c) => v >= c).length;  // 0..3
const NDVI_CUTS = [0.2, 0.4, 0.6], NDMI_CUTS = [-0.1, 0.1, 0.3];
/** "same" within 0.03, "a little" up to 0.1, "much" beyond. */
const step = (d: number) => (Math.abs(d) < 0.03 ? "same" : d > 0 ? (d > 0.1 ? "up2" : "up") : d < -0.1 ? "down2" : "down");

function Summary({ lines }: { lines: string[] }) {
  const { t } = useI18n();
  if (!lines.length) return null;
  return (
    <div className="rounded-field border border-emerald-200 bg-emerald-soft/60 p-4">
      <h3 className="mb-2 flex items-center gap-2 font-semibold text-forest"><MessageSquareText className="size-5" aria-hidden />{t("sum.title")}</h3>
      <ul className="grid list-disc gap-1.5 pl-5 leading-relaxed">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
    </div>
  );
}

function LayerPicker({ layer, set }: { layer: SatLayer; set: (l: SatLayer) => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("m.layer")}>
      {LAYERS.map((l) => <button key={l} role="radio" aria-checked={layer === l} onClick={() => set(l)} className={cn("min-h-10 rounded-full border border-line px-3.5 text-[15px] font-medium", layer === l ? "border-forest bg-forest text-ivory" : "bg-paper hover:bg-emerald-soft")}>{t(`sat.layer.${l}`)}</button>)}
    </div>
  );
}

function Legend({ kind }: { kind: "ndvi" | "ndmi" | "change" }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-1 text-sm text-muted">
      <div className="h-3 w-full max-w-sm rounded-[3px]" style={{ background: RAMP[kind] }} aria-hidden />
      <div className="flex max-w-sm justify-between gap-2"><span>{t(`sat.lo.${kind}`)}</span><span>{t(`sat.hi.${kind}`)}</span></div>
      <p className="flex items-center gap-2"><span aria-hidden className="size-3 rounded-[2px] bg-[repeating-linear-gradient(45deg,#cdcdcd_0_3px,#afafaf_3px_6px)]" />{t("sat.no_reading")}</p>
    </div>
  );
}

/** A satellite layer laid over the sharp aerial photo, at its real place and size. */
function LayerMap({ farm, obs, src, label }: { farm: Farm; obs: { corners: [number, number][] | null }; src?: string; label: string }) {
  const { t } = useI18n();
  const [opacity, setOpacity] = useState(0.8);
  const url = media(src);
  const corners = obs.corners;
  // the same object between renders, so moving the slider does not load the picture again
  const image = useMemo(() => (url && corners ? { url, corners } : null), [url, corners]);
  return (
    <div className="grid gap-2">
      <FarmMap label={label} boundary={farm.boundary} image={image} opacity={opacity} smooth className="h-[22rem] sm:h-[26rem]" />
      <label className="flex max-w-sm items-center gap-3 text-[15px] text-muted">
        <span className="shrink-0">{t("m.opacity")}</span>
        <input type="range" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="w-full accent-forest" />
      </label>
    </div>
  );
}

function MapView({ farm, obs, clear }: { farm: Farm; obs: SatObs[]; clear: SatObs[] }) {
  const { t, lang } = useI18n();
  const [layer, setLayer] = useState<SatLayer>("ndvi");
  const [pick, setPick] = useState<string | null>(null);
  const cur = obs.find((o) => o.id === pick) ?? clear[0] ?? obs[0];
  const prev = clear.find((o) => o.date < cur.date);
  const stat = layer === "ndmi" ? cur.ndmi : cur.ndvi;
  const before = layer === "ndmi" ? prev?.ndmi : prev?.ndvi;
  const day = (d: string) => fmtDate(d, lang, { day: "numeric", month: "long" });
  const lines: string[] = [];
  if (layer === "true_colour") lines.push(t("sum.tc", { date: day(cur.date) }));
  else if (stat) {
    const idx = layer === "ndmi" ? "ndmi" : "ndvi";
    lines.push(t(`sum.${idx}`, { date: day(cur.date), level: t(`sum.${idx}.l${level(stat.median, idx === "ndmi" ? NDMI_CUTS : NDVI_CUTS)}` as "sum.ndvi.l0"), v: stat.median.toFixed(2) }));
    lines.push(t(`sum.${idx}.colours`));
    if (before && prev) lines.push(t(`sum.chg.${step(stat.median - before.median)}`, { date: day(prev.date) }));
  }
  if (layer !== "ndmi" && cur.weak) {
    const part = partOf(farm, cur.weak);
    lines.push(cur.weak.share > 0 && part ? t("sum.weak", { pct: pct(cur.weak.share, lang), part: t(`sum.part.${part}`) }) : t("sum.weak_none"));
  }
  return (
    <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
      <LayerPicker layer={layer} set={setLayer} />
      <div>
        <p className="mb-2 text-[15px] text-muted">{t("sat.dates", { n: clear.length, total: obs.length })}</p>
        <div className="-mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 pb-2" role="listbox" aria-label={t("m.image_date")}>
          {obs.map((o) => {
            const ok = usable(o);
            return (
              <button key={o.id} role="option" aria-selected={o.id === cur.id} disabled={!ok} onClick={() => setPick(o.id)} title={tr(t, "m.st.", o.status)}
                className={cn("flex min-h-12 shrink-0 snap-start flex-col items-center justify-center rounded-field border px-2.5 text-sm tabular-nums", o.id === cur.id ? "border-forest bg-forest text-ivory" : ok ? "border-line bg-paper hover:bg-emerald-soft" : "border-dashed border-line bg-ivory text-muted")}>
                <span className="font-medium">{fmtDate(o.date, lang, { day: "numeric", month: "short" })}</span>
                {ok ? <span className={cn("text-xs", o.id === cur.id ? "text-ivory/80" : "text-muted")}>{o.ndvi!.median.toFixed(2)}</span> : <Cloud className="size-3.5" aria-label={tr(t, "m.st.", o.status)} />}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] [&>*]:min-w-0">
        <div className="grid gap-2">
          <LayerMap farm={farm} obs={cur} src={cur.images[layer]} label={`${t(`sat.layer.${layer}`)}, ${fmtDate(cur.date, lang)}`} />
          {layer !== "true_colour" && <Legend kind={layer} />}
          <Summary lines={lines} />
        </div>
        <div className="grid content-start gap-3">
          <p className="text-lg font-semibold">{fmtDate(cur.date, lang)} <span className="text-[15px] font-normal text-muted">· {tr(t, "m.st.", cur.status)}{cur.clear != null && `, ${t("sat.clear_share", { pct: pct(cur.clear, lang) })}`}</span></p>
          {stat && layer !== "true_colour" && (
            <dl className="grid grid-cols-2 gap-3">
              <div className="rounded-field bg-ivory p-3"><dt className="text-[15px] text-muted">{t("sat.median")}</dt><dd className="text-2xl font-semibold tabular-nums">{stat.median.toFixed(2)}</dd></div>
              <div className="rounded-field bg-ivory p-3"><dt className="text-[15px] text-muted">{prev ? t("sat.vs_prev", { date: fmtDate(prev.date, lang, { day: "numeric", month: "short" }) }) : t("sat.range")}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{before ? signed(stat.median - before.median) : `${stat.p10.toFixed(2)}–${stat.p90.toFixed(2)}`}</dd></div>
            </dl>
          )}
          {cur.weak && (cur.weak.share > 0 && cur.weak.lat != null ? (
            <div className="grid gap-2 rounded-field border border-amber-200 bg-amber-50 p-3">
              <p className="font-medium">{t("sat.weak", { pct: pct(cur.weak.share, lang) })}</p>
              <p className="text-[15px] text-muted">{t("sat.weak_text")}</p>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline"><a href={`geo:${cur.weak.lat},${cur.weak.lon}?q=${cur.weak.lat},${cur.weak.lon}`}><Footprints aria-hidden />{t("sat.weak_go")}</a></Button>
                <Button asChild size="sm"><Link href="/scan"><ScanLine aria-hidden />{t("sat.weak_scan")}</Link></Button>
              </div>
              <p className="text-sm text-muted tabular-nums">{cur.weak.lat.toFixed(5)}, {cur.weak.lon!.toFixed(5)}</p>
            </div>
          ) : <p className="rounded-field bg-emerald-soft p-3 text-forest">{t("sat.weak_none")}</p>)}
        </div>
      </div>
    </div>
  );
}

function CompareView({ farm, clear }: { farm: Farm; clear: SatObs[] }) {
  const { t, lang } = useI18n();
  const [a, setA] = useState(clear[Math.min(clear.length - 1, 3)]?.id ?? "");
  const [b, setB] = useState(clear[0]?.id ?? "");
  const [layer, setLayer] = useState<SatLayer>("ndvi");
  const [show, setShow] = useState<"a" | "b" | "change">("change");
  const ok = a && b && a !== b;
  const cmp = useApi<SatCompare>(ok ? `/farms/${farm.id}/satellite/compare?a=${a}&b=${b}` : null);
  if (clear.length < 2) return <p className="text-muted">{t("sat.need2")}</p>;
  const day = (d: string) => fmtDate(d, lang, { day: "numeric", month: "long" });
  const compareLines = (c: SatCompare) => {
    const out = [t("sum.cmp", { a: day(c.a.date), b: day(c.b.date), days: c.days_apart }),
      t("sum.cmp.parts", { better: pct(c.improved!, lang), same: pct(c.same!, lang), worse: pct(c.declined!, lang) }),
      t("sum.cmp.colours")];
    const worse = partOf(farm, c.declined_at), better = partOf(farm, c.improved_at);
    if (worse && c.declined! >= 0.05) out.push(t("sum.cmp.where_worse", { part: t(`sum.part.${worse}`) }));
    if (better && c.improved! >= 0.05) out.push(t("sum.cmp.where_better", { part: t(`sum.part.${better}`) }));
    out.push(t(`sum.cmp.overall.${step(c.mean!)}`));
    return out;
  };
  const opt = clear.map((o) => <option key={o.id} value={o.id}>{fmtDate(o.date, lang)} · {o.ndvi!.median.toFixed(2)}</option>);
  const c = cmp.data;
  return (
    <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
        <Field label={t("sat.earlier")}>{(p) => <Select {...p} value={a} onChange={(e) => setA(e.target.value)}>{opt}</Select>}</Field>
        <MoveRight className="hidden size-6 self-center text-muted sm:block" aria-hidden />
        <Field label={t("sat.later")}>{(p) => <Select {...p} value={b} onChange={(e) => setB(e.target.value)}>{opt}</Select>}</Field>
      </div>
      {show !== "change" && <LayerPicker layer={layer} set={setLayer} />}
      {!ok ? <p className="text-muted">{t("sat.pick_two")}</p> : cmp.error ? <ErrorNote error={cmp.error} retry={cmp.reload} /> : !c ? <Loading /> : (
        <>
          <Segmented label={t("sat.show")} value={show} onChange={setShow} options={[
            { id: "a", label: fmtDate(c.a.date, lang, { day: "numeric", month: "short" }) },
            { id: "b", label: fmtDate(c.b.date, lang, { day: "numeric", month: "short" }) },
            { id: "change", label: t("sat.change") }]} />
          <LayerMap farm={farm} obs={show === "change" ? c : show === "a" ? c.a : c.b} src={show === "change" ? c.image : (show === "a" ? c.a : c.b).images[layer]}
            label={show === "change" ? t("sat.change") : `${t(`sat.layer.${layer}`)}, ${fmtDate((show === "a" ? c.a : c.b).date, lang)}`} />
          <div className="grid gap-4 md:grid-cols-2">
            <Legend kind={show === "change" ? "change" : layer === "ndmi" ? "ndmi" : "ndvi"} />
            {c.pixels > 0 && c.mean !== undefined ? (
              <div className="grid gap-2">
                <p className="font-medium">{t("sat.avg", { v: signed(c.mean), days: c.days_apart })}</p>
                <div className="flex h-3 overflow-hidden rounded-[3px] bg-line" aria-hidden>
                  <span style={{ width: `${c.declined! * 100}%`, background: "rgb(190,50,40)" }} />
                  <span style={{ width: `${c.same! * 100}%`, background: "rgb(222,222,222)" }} className="border-x-2 border-paper" />
                  <span style={{ width: `${c.improved! * 100}%`, background: "rgb(40,130,60)" }} />
                </div>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[15px]">
                  <li className="inline-flex items-center gap-1.5"><TrendingDown className="size-4 text-danger" aria-hidden />{t("sat.declined", { pct: pct(c.declined!, lang) })}</li>
                  <li>{t("sat.same", { pct: pct(c.same!, lang) })}</li>
                  <li className="inline-flex items-center gap-1.5"><TrendingUp className="size-4 text-emerald" aria-hidden />{t("sat.improved", { pct: pct(c.improved!, lang) })}</li>
                </ul>
              </div>
            ) : <p className="text-muted">{t("sat.no_overlap")}</p>}
          </div>
          {c.pixels > 0 && c.mean !== undefined && <Summary lines={compareLines(c)} />}
        </>
      )}
    </div>
  );
}

function TrendView({ view, clear }: { view: SatView; clear: SatObs[] }) {
  const { t, lang } = useI18n();
  const today = isoDay(new Date());
  const tr2 = view.trend;
  const data = useMemo<Outlook[]>(() => {
    const since = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
    const hist: Outlook[] = clear.filter((o) => o.date >= since && (o.clear ?? 0) >= 0.5).map((o) => ({ day: o.date, mean: o.ndvi!.mean, p10: o.ndvi!.p10, p90: o.ndvi!.p90 })).reverse();
    if (!tr2) return hist;
    const byDay = new Map(hist.map((h) => [h.day, h]));
    for (const p of tr2.projection) byDay.set(p.date, { ...(byDay.get(p.date) ?? { day: p.date }), est: p.ndvi, low: p.low, high: p.high });
    return [...byDay.values()].sort((x, y) => x.day.localeCompare(y.day));
  }, [clear, tr2]);
  const end = tr2?.projection.at(-1);
  const Dir = tr2?.direction === "down" ? TrendingDown : tr2?.direction === "up" ? TrendingUp : MoveRight;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] [&>*]:min-w-0">
      <div className="grid content-start gap-3">
        <h3 className="text-lg font-semibold">{t("sat.trend")}</h3>
        {tr2 ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold", tr2.direction === "down" ? "bg-warn-soft text-warn" : "bg-emerald-soft text-forest")}><Dir className="size-4" aria-hidden />{t(`sat.dir.${tr2.direction}`)}</span>
            <span className="tabular-nums">{t("sat.per_week", { v: signed(tr2.per_week) })}</span>
            {end && <span className="text-muted">{t("sat.by", { date: fmtDate(end.date, lang, { day: "numeric", month: "short" }), v: end.ndvi.toFixed(2), lo: end.low.toFixed(2), hi: end.high.toFixed(2) })}</span>}
          </p>
        ) : <p className="text-muted">{t("sat.no_trend")}</p>}
        {data.length > 1 && <OutlookChart data={data} today={today} labels={{ title: t("sat.trend"), mean: t("sat.mean"), range: t("sat.range"), estimate: t("sat.estimate"), today: t("sat.today") }} />}
        {tr2 && <p className="max-w-prose text-[15px] text-muted">{t("sat.estimate_note", { n: tr2.points_used })}</p>}
        {tr2 && end && <Summary lines={[t(`sum.trend.${tr2.direction}`), t("sum.trend.ahead", { date: fmtDate(end.date, lang, { day: "numeric", month: "long" }), v: end.ndvi.toFixed(2), level: t(`sum.ndvi.l${level(end.ndvi, NDVI_CUTS)}` as "sum.ndvi.l0") })]} />}
      </div>
      <div className="grid content-start gap-3">
        <h3 className="flex items-center gap-2 text-lg font-semibold"><CalendarClock className="size-5 text-emerald" aria-hidden />{t("sat.next")}</h3>
        {view.next_passes.length ? (
          <ul className="divide-y divide-line rounded-field border border-line">
            {view.next_passes.slice(0, 6).map((p) => <li key={p.date + p.platform} className="flex items-center justify-between gap-3 px-3 py-2"><span className="font-medium tabular-nums">{fmtDate(p.date, lang, { weekday: "short", day: "numeric", month: "short" })}</span><span className="text-sm text-muted">{`Sentinel-${(p.platform.split("-")[1] ?? "2").toUpperCase()}`}</span></li>)}
          </ul>
        ) : <p className="text-muted">{t("sat.no_next")}</p>}
        <p className="text-[15px] text-muted">{t("sat.next_note")}</p>
        <Link href="/risk" className="flex items-start gap-3 rounded-field border border-line p-3 hover:bg-emerald-soft">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
          <span><span className="block font-medium">{t("sat.risk")}</span><span className="text-[15px] text-muted">{t("sat.risk_text")}</span></span>
        </Link>
      </div>
    </div>
  );
}
