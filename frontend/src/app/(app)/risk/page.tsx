"use client";
import { CalendarDays, ChevronDown, CloudRain, Droplets, ScanLine, ShieldAlert, ShieldCheck, SprayCan, Thermometer, Wind } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FarmPicker, NeedsFarm } from "@/components/app-shell";
import { WeatherCharts } from "@/components/charts";
import { FarmMap } from "@/components/farm-map";
import { KnowledgePanel, SourceLinks } from "@/components/knowledge";
import { Button } from "@/components/ui/button";
import { ErrorNote, Loading, Notice, PageHead, Panel, PanelTitle, Segmented } from "@/components/ui/misc";
import { useApi } from "@/lib/api";
import { useFarm } from "@/lib/farm";
import { fmtDate, num } from "@/lib/format";
import { cropName, tr, useI18n } from "@/lib/i18n";
import { outlook } from "@/lib/season";
import type { Assessment, Farm, Knowledge, Risk, RiskMap, Weather } from "@/lib/types";
import { cn } from "@/lib/utils";

type H = "3" | "7" | "14";
const LEVEL = { high: 3, moderate: 2, low: 1, unavailable: 0 } as const;
const TONE = {
  high: { banner: "from-red-600 via-rose-600 to-red-800", card: "border-l-red-500", pill: "bg-red-100 text-red-800", bar: "bg-red-500", day: "bg-red-500 text-white" },
  moderate: { banner: "from-amber-500 via-orange-500 to-amber-700", card: "border-l-amber-500", pill: "bg-amber-100 text-amber-900", bar: "bg-amber-500", day: "bg-amber-400 text-amber-950" },
  low: { banner: "from-emerald-600 via-emerald-700 to-forest", card: "border-l-emerald-500", pill: "bg-emerald-100 text-emerald-800", bar: "bg-emerald-500", day: "bg-amber-300 text-amber-950" },
  unavailable: { banner: "from-slate-500 to-slate-700", card: "border-l-slate-300", pill: "bg-slate-100 text-slate-700", bar: "bg-slate-300", day: "bg-slate-300" },
} as const;
type Entry = Extract<Risk, { available: true }>["diseases"][number];

export default function Page() {
  const { t } = useI18n();
  const { farms, farm } = useFarm();
  if (farms.error && !farms.data) return <><PageHead title={t("r.title")} /><ErrorNote error={farms.error} retry={farms.reload} /></>;
  if (!farms.data) return <Loading />;
  return <><PageHead title={t("r.title")} intro={t("r.intro")}><FarmPicker /></PageHead>{farm ? <View key={farm.id} farm={farm} /> : <NeedsFarm />}</>;
}

function View({ farm }: { farm: Farm }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const risk = useApi<Risk>(`/farms/${farm.id}/risk`);
  const weather = useApi<Weather>(`/farms/${farm.id}/weather`);
  const map = useApi<RiskMap>(`/farms/${farm.id}/risk/map`);
  const [h, setH] = useState<H>("7");
  const r = risk.data, w = weather.data, s = map.data?.surface;
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <Panel>
        {risk.error ? <ErrorNote error={risk.error} retry={risk.reload} /> : !r ? <Loading /> : !r.available ? (
          <Notice action={r.reason === "no_active_crop" && <Button asChild size="sm"><Link href="/farm">{t("r.add_crop")}</Link></Button>}>{tr(t, "r.", r.reason, { crop: cropName(t, r.crop ?? "") })}</Notice>
        ) : <>
          <PanelTitle action={<Segmented label={t("r.days", { n: "" })} value={h} onChange={setH} options={(["3", "7", "14"] as const).map((n) => ({ id: n, label: t("r.days", { n }) }))} />}>{cropName(t, r.crop)}</PanelTitle>
          <Banner diseases={r.diseases} h={h} />
          <ul className="mt-4 grid gap-3">{[...r.diseases].sort((a, b) => LEVEL[b.horizons[h].suitability] - LEVEL[a.horizons[h].suitability] || (b.horizons[h].favourable_days ?? 0) - (a.horizons[h].favourable_days ?? 0)).map((d) => <Disease key={d.label} d={d} a={d.horizons[h]} />)}</ul>
          <p className="mt-3 max-w-prose text-[15px] text-muted">{t("r.legend", { h: Math.round(r.thresholds.high * 100), m: Math.round(r.thresholds.moderate * 100) })}{h === "14" && ` ${t("r.lower_conf")}`}</p>
        </>}
      </Panel>
      <Panel>
        <PanelTitle sub={t("r.humid_note")}>{t("r.weather")}</PanelTitle>
        {weather.error ? <ErrorNote error={weather.error} retry={weather.reload} /> : !w ? <Loading /> : <>
          <p className="tabular mb-3">{t("r.now")}: <b>{num(w.current.temperature, lang, 1)} °C</b>, {t("r.humidity").toLowerCase()} {num(w.current.humidity, lang)}%, {t("r.rain").toLowerCase()} {num(w.current.rainfall_mm, lang, 1)} mm, {t("r.wind").toLowerCase()} {num(w.current.wind_speed, lang)} km/h</p>
          <Outlook w={w} />
          <WeatherCharts days={w.days} today={w.today} />
          <p className="mt-3 text-sm text-muted"><a className="underline underline-offset-3" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Weather data by Open-Meteo.com</a> (CC BY 4.0)</p>
        </>}
      </Panel>
      <Panel>
        <PanelTitle sub={t("r.map_text")}>{t("r.map")}</PanelTitle>
        {map.error ? <ErrorNote error={map.error} retry={map.reload} /> : !s ? <Loading /> : <>
          <FarmMap label={t("r.map")} boundary={farm.boundary} scans={map.data?.observations} onScan={(id) => router.push(`/scan?id=${id}`)} surface={s.available ? s.cells : null} />
          <p className="tabular mt-3 max-w-prose text-[15px]">{s.available ? `${t("r.sf.ok", { n: s.observations ?? 0, reach: num(s.reach_m ?? 0, lang) })} ${t("r.sf.error", { rmse: (s.rmse ?? 0).toFixed(2), base: (s.baseline_rmse ?? 0).toFixed(2) })}` : tr(t, "r.sf.", s.reason ?? "", { required: s.required ?? "", positive: s.required_positive ?? "", n: s.observations ?? 0 })}</p>
        </>}
        {r?.available && <p className="mt-4 max-w-prose border-t border-line pt-3 text-[15px] text-muted"><b className="text-ink">{t("r.ml")}.</b> {t("r.ml_text", { d: r.ml_forecast.needed.labelled_observation_days, s: r.ml_forecast.needed.seasons, hd: r.ml_forecast.have.labelled_observation_days, hs: r.ml_forecast.have.seasons })}</p>}
      </Panel>
    </div>
  );
}

/** Three steps filled, so the level reads without colour. */
function Level({ a }: { a: Assessment }) {
  const { t } = useI18n();
  const n = LEVEL[a.suitability];
  return <span className="flex items-center gap-2.5"><span aria-hidden className="flex items-end gap-0.5">{[1, 2, 3].map((i) => <span key={i} className={cn("w-2 rounded-[1px]", i === 1 ? "h-2" : i === 2 ? "h-3.5" : "h-5", i <= n ? ["", "bg-emerald", "bg-data-2", "bg-danger"][n] : "bg-line")} />)}</span><span className={cn("rounded-full px-2.5 py-0.5 text-sm font-semibold", TONE[a.suitability].pill)}>{t(`r.s.${a.suitability}`)}</span></span>;
}

function Disease({ d, a }: { d: Entry; a: Assessment }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const c = d.context;
  return (
    <li className={cn("overflow-hidden rounded-field border border-l-[6px] border-line bg-paper", TONE[a.suitability].card)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="grid w-full items-center gap-x-6 gap-y-2 p-3.5 text-left hover:bg-emerald-soft/30 sm:grid-cols-[1.2fr_1fr_1.3fr_auto] sm:p-4">
        <span><span className="block text-lg font-semibold">{d.name}</span>{c.previous_detections > 0 && <span className="mt-0.5 inline-block rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-800">{t("rx.found_before", { n: c.previous_detections })}</span>}</span>
        <Level a={a} />
        <span className="tabular text-[15px] text-muted">{a.suitability === "unavailable" ? tr(t, "r.", a.reason ?? "no_weather_rule") : <>
          {t("r.fav_days", { a: a.favourable_days ?? 0, b: a.total_days ?? 0 })}
          {a.total_days ? <span aria-hidden className="mt-1 block h-2 overflow-hidden rounded-full bg-line/40"><span className={cn("block h-full rounded-full", TONE[a.suitability].bar)} style={{ width: `${Math.max(3, ((a.favourable_days ?? 0) / a.total_days) * 100)}%` }} /></span> : null}
        </>}</span>
        <ChevronDown className={cn("size-5 text-emerald transition-transform max-sm:hidden", open && "rotate-180")} aria-hidden />
      </button>
      {a.days && <ul aria-hidden className="flex gap-1 px-3.5 pb-3 sm:px-4">{a.days.map((x) => <li key={x.day} title={fmtDate(x.day, lang)} className={cn("h-2.5 flex-1 rounded-sm", x.favourable ? TONE[a.suitability].day : "bg-emerald-100")} />)}</ul>}
      {open && <div className="grid gap-4 border-t border-line px-3.5 py-4 sm:px-4">
        {a.days && <div><p className="mb-1.5 flex items-center gap-1.5 text-[15px] font-semibold"><CalendarDays className="size-4" aria-hidden />{t("rx.calendar")}</p><ul className="tabular flex flex-wrap gap-1">{a.days.map((x) => <li key={x.day} className={cn("rounded-[4px] px-2 py-1 text-center text-sm", x.favourable ? cn("font-semibold", TONE[a.suitability].day) : "bg-emerald-50 text-emerald-900")}>{fmtDate(x.day, lang, { weekday: "short", day: "numeric" })}<span className="sr-only">: {t(x.favourable ? "r.s.high" : "r.s.low")}</span></li>)}</ul><p className="mt-1.5 text-sm text-muted">{t("rx.calendar_key")}</p></div>}
        <p className={cn("rounded-field p-3 text-[15px] font-medium", TONE[a.suitability].pill)}>{t(`rx.do.${a.suitability}`)}</p>
        {a.rule && <p className="max-w-prose"><b>{t("r.why")}:</b> {a.rule.text} <a href={a.rule.source_url} target="_blank" rel="noopener noreferrer" className="text-emerald underline underline-offset-3">{t("c.source")}</a></p>}
        <p>{c.previous_detections ? t("r.found_here", { n: c.previous_detections, date: c.last_detected ? fmtDate(c.last_detected, lang) : "" }) : t("r.not_found")}{c.treatments.map((x) => `. ${t("r.treated", { date: fmtDate(x.date, lang) })}: ${x.description}`).join("")}</p>
        <About label={d.label} fallback={d.sources} />
      </div>}
    </li>
  );
}
function About({ label, fallback }: { label: string; fallback: Entry["sources"] }) {
  const k = useApi<Knowledge>(`/knowledge/${label}`);
  return k.data ? <KnowledgePanel k={k.data} /> : k.loading ? <Loading /> : <SourceLinks items={fallback} />;
}

/** The disease the weather favours most, in one coloured line with what to do. */
function Banner({ diseases, h }: { diseases: Entry[]; h: H }) {
  const { t } = useI18n();
  const sorted = [...diseases].sort((a, b) => LEVEL[b.horizons[h].suitability] - LEVEL[a.horizons[h].suitability] || (b.horizons[h].favourable_days ?? 0) - (a.horizons[h].favourable_days ?? 0));
  const top = sorted[0];
  if (!top) return null;
  const a = top.horizons[h];
  const n = (k: Assessment["suitability"]) => diseases.filter((d) => d.horizons[h].suitability === k).length;
  const Icon = a.suitability === "low" ? ShieldCheck : ShieldAlert;
  return (
    <section className={cn("relative overflow-hidden rounded-field bg-linear-to-br p-5 text-white shadow-md", TONE[a.suitability].banner)}>
      <Icon aria-hidden className="pointer-events-none absolute -right-6 -bottom-8 size-40 text-white/10" />
      <p className="text-sm font-semibold tracking-wide text-white/85 uppercase">{t("rx.next", { n: h })}</p>
      <p className="mt-1 text-2xl font-bold sm:text-3xl">{a.suitability === "low" ? t("rx.calm") : t(`rx.top.${a.suitability === "high" ? "high" : "moderate"}`, { name: top.name })}</p>
      {a.suitability !== "unavailable" && a.total_days ? <p className="mt-1 text-white/90">{t("r.fav_days", { a: a.favourable_days ?? 0, b: a.total_days })}</p> : null}
      <p className="relative mt-3 max-w-prose rounded-field bg-white/15 p-3 font-medium">{t(`rx.do.${a.suitability}`)}</p>
      <div className="relative mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
        <span className="rounded-full bg-white/20 px-3 py-1">{t("rx.count.high", { n: n("high") })}</span>
        <span className="rounded-full bg-white/20 px-3 py-1">{t("rx.count.moderate", { n: n("moderate") })}</span>
        <span className="rounded-full bg-white/20 px-3 py-1">{t("rx.count.low", { n: n("low") })}</span>
        <Link href="/scan" className="ml-auto inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-ink hover:bg-ivory"><ScanLine className="size-4" aria-hidden />{t("rx.scan")}</Link>
      </div>
    </section>
  );
}

/** Totals of the coming week of weather. */
function Outlook({ w }: { w: Weather }) {
  const { t, lang } = useI18n();
  const o = outlook(w.days, w.today);
  if (!o) return null;
  const tiles = [
    { i: CloudRain, c: "from-sky-50 to-sky-100 text-sky-950", ic: "bg-sky-500", label: t("rx.o.rain"), value: `${num(o.rain, lang, 1)} mm`, sub: t("rx.o.rain_days", { n: o.rainyDays }) },
    { i: Droplets, c: "from-indigo-50 to-indigo-100 text-indigo-950", ic: "bg-indigo-500", label: t("rx.o.wet"), value: t("rx.o.hours", { n: num(o.wetHours, lang) }), sub: t("rx.o.wet_sub") },
    { i: Thermometer, c: "from-orange-50 to-orange-100 text-orange-950", ic: "bg-orange-500", label: t("rx.o.temp"), value: `${num(o.tMin, lang)}–${num(o.tMax, lang)} °C`, sub: t("rx.o.days", { n: o.days }) },
    { i: Wind, c: "from-teal-50 to-teal-100 text-teal-950", ic: "bg-teal-500", label: t("rx.o.wind"), value: `${num(o.windMax, lang)} km/h`, sub: t("rx.o.wind_sub") },
    { i: SprayCan, c: "from-emerald-50 to-emerald-100 text-emerald-950", ic: "bg-emerald-500", label: t("rx.o.spray"), value: t("rx.o.of", { a: o.sprayDays, b: o.days }), sub: t("rx.o.spray_sub") },
  ];
  return (
    <ul className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {tiles.map((x) => (
        <li key={x.label} className={cn("flex min-w-0 items-center gap-3 rounded-field bg-linear-to-br p-3", x.c)}>
          <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-white", x.ic)}><x.i className="size-4.5" /></span>
          <div className="min-w-0"><p className="text-sm font-medium opacity-80">{x.label}</p><p className="tabular text-lg font-bold">{x.value}</p><p className="truncate text-xs opacity-75">{x.sub}</p></div>
        </li>))}
    </ul>
  );
}
