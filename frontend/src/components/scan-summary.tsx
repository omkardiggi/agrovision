"use client";
import { AlertTriangle, Bug, CalendarClock, CheckCircle2, CloudRain, ExternalLink, FlaskConical, IndianRupee, Leaf, ShieldCheck, Sprout, Store, Timer, TrendingUp, Trophy, Wheat, Wind } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { labelName } from "@/components/app-shell";
import { localize, SprayList } from "@/components/knowledge";
import { Field, Input } from "@/components/ui/form";
import { ErrorNote, Loading } from "@/components/ui/misc";
import { useApi } from "@/lib/api";
import { acres as toAcres, fmtDate, money, num } from "@/lib/format";
import { cropName, tr, useI18n, type Lang } from "@/lib/i18n";
import { sprayMath, type ScanPlan, type Verdict } from "@/lib/spray";
import type { Knowledge, Scan } from "@/lib/types";
import { cn } from "@/lib/utils";

const LEVEL = { high: { bar: "bg-emerald-500", chip: "bg-emerald-100 text-emerald-900" }, good: { bar: "bg-amber-500", chip: "bg-amber-100 text-amber-900" }, possible: { bar: "bg-rose-500", chip: "bg-rose-100 text-rose-900" } } as const;
const URGENCY = {
  act_now: { card: "from-rose-600 to-red-800", chip: "bg-white/20" },
  this_week: { card: "from-orange-500 to-amber-700", chip: "bg-white/20" },
  watch: { card: "from-amber-400 to-yellow-600", chip: "bg-black/10" },
  none: { card: "from-emerald-600 to-forest", chip: "bg-white/20" },
} as const;
const STAGE = { early: "bg-amber-300 text-amber-950", moderate: "bg-orange-500 text-white", severe: "bg-red-600 text-white" } as const;
const SPEED = { slow: "bg-emerald-500", medium: "bg-amber-500", fast: "bg-red-600" } as const;
/** Advice lines about feeding the crop, found in the checked text by their English wording; the translation has the same lines in the same order. */
const FEEDING = /fertili[sz]|nitrogen|potass|calcium|phosph|nutri|manure|compost|lime\b/i;

const nameOf = (s: Scan, lang: Lang, label: string, fallback: string) => (s.knowledge[label] ? localize(s.knowledge[label], lang).disease_name : fallback || labelName(label));

export function ScanSummary({ scan }: { scan: Scan }) {
  const { t, lang } = useI18n();
  const { data: p, error, reload } = useApi<ScanPlan>(`/scans/${scan.id}/plan`);
  if (error && !p) return <ErrorNote error={error} retry={reload} className="mb-4" />;
  if (!p) return <Loading label={t("p.loading")} className="mb-4" />;
  const v = p.verdict;
  if (!v) return null;
  const k = !v.healthy && scan.knowledge[v.label] ? localize(scan.knowledge[v.label], lang) : null;
  const english = !v.healthy ? scan.knowledge[v.label] : undefined;
  return (
    <section aria-label={t("p.title")} className="mb-6 grid gap-4">
      <Hero scan={scan} plan={p} v={v} k={k} />
      {k && english && <Tiles scan={scan} plan={p} k={k} english={english} />}
      {v.healthy && <CheckAgain scan={scan} days={p.urgency.check_again_days} />}
      <SprayPlanner plan={p} healthy={v.healthy} />
    </section>
  );
}

function Hero({ scan, plan: p, v, k }: { scan: Scan; plan: ScanPlan; v: Verdict; k: Knowledge | null }) {
  const { t, lang } = useI18n();
  const u = URGENCY[p.urgency.level];
  const sev = p.severity;
  return (
    <div className={cn("overflow-hidden rounded-field bg-linear-to-br text-white shadow-sm", u.card)}>
      <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <p className="text-sm font-medium tracking-wide uppercase opacity-90">{t("p.title")} · {cropName(t, v.crop)}</p>
          <h2 className="mt-1 text-3xl leading-tight font-bold sm:text-4xl">{v.healthy ? t("p.healthy") : nameOf(scan, lang, v.label, v.name)}</h2>
          {k?.scientific_name && <p className="mt-0.5 italic opacity-85" lang="la">{k.scientific_name}</p>}
          {!v.healthy && <p className="mt-1 opacity-90">{v.confirmed ? t("p.both") : t("p.one")}</p>}
          {v.healthy && <p className="mt-2 max-w-prose opacity-95">{t("p.healthy_note")}</p>}
          <div className="mt-4 rounded-field bg-white/95 p-3 text-ink">
            <div className="flex items-center justify-between gap-3 text-[15px]">
              <span className={cn("rounded-full px-2.5 py-0.5 font-semibold", LEVEL[v.level].chip)}>{t(`p.conf.${v.level}`)}</span>
              <span className="tabular font-semibold">{t("p.match")} {Math.round(v.confidence * 100)}%</span>
            </div>
            <div aria-hidden className="mt-2 h-3 overflow-hidden rounded-full bg-line/60"><div className={cn("h-full rounded-full transition-all", LEVEL[v.level].bar)} style={{ width: `${Math.max(4, v.confidence * 100)}%` }} /></div>
            {v.runner_up && !v.healthy && <p className="mt-2 text-[15px] text-muted">{t("p.second", { name: `${nameOf(scan, lang, v.runner_up.label, v.runner_up.name)}${v.confirmed ? "" : ` (${Math.round(v.runner_up.confidence * 100)}%)`}` })}</p>}
          </div>
        </div>
        <div className="grid content-start gap-3">
          <div className={cn("rounded-field p-4", u.chip)}>
            <p className="flex items-center gap-2 text-xl font-bold">{p.urgency.level === "none" ? <CheckCircle2 aria-hidden /> : <AlertTriangle aria-hidden />}{t(`p.urg.${p.urgency.level}`)}</p>
            <p className="mt-1 opacity-95">{t(`p.urg_note.${p.urgency.level}`)}</p>
          </div>
          {!v.healthy && (
            <div className="rounded-field bg-white/95 p-4 text-ink">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                {sev.stage ? <span className={cn("rounded-full px-2.5 py-0.5 text-[15px] font-semibold", STAGE[sev.stage])}>{t(`p.stage.${sev.stage}`)}</span> : <span />}
                {sev.percent != null && <span className="tabular text-3xl font-bold">{num(sev.percent, lang, 1)}%</span>}
              </div>
              <SeverityScale percent={sev.percent} />
              <p className="mt-2 text-[15px] text-muted">{sev.percent != null ? t("p.affected", { n: num(sev.percent, lang, 1) }) : t("p.affected_na")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Green to red, with a marker at the measured share. The scale stops at 30 %, past which every photo reads as severe. */
function SeverityScale({ percent }: { percent: number | null }) {
  const at = percent == null ? null : Math.min(100, (percent / 30) * 100);
  return (
    <div aria-hidden className="relative mt-3">
      <div className="flex h-3 overflow-hidden rounded-full"><div className="w-1/6 bg-emerald-500" /><div className="w-1/3 bg-amber-400" /><div className="flex-1 bg-red-600" /></div>
      {at != null && <div className="absolute -top-1 h-5 w-1.5 -translate-x-1/2 rounded-full bg-ink ring-2 ring-white" style={{ left: `${at}%` }} />}
    </div>
  );
}

function Tile({ icon, title, tone, children, className }: { icon: ReactNode; title: string; tone: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-field border border-line bg-paper p-4 shadow-xs", className)}>
      <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><span className={cn("grid size-9 shrink-0 place-items-center rounded-full", tone)}>{icon}</span>{title}</h3>
      {children}
    </div>
  );
}

const Bullets = ({ items, dot }: { items: string[]; dot: string }) => (
  <ul className="grid gap-1.5">{items.map((x) => <li key={x} className="flex gap-2"><span aria-hidden className={cn("mt-2 size-2 shrink-0 rounded-full", dot)} />{x}</li>)}</ul>
);

function Checklist({ items, id }: { items: string[]; id: string }) {
  const [done, setDone] = useState<Record<number, boolean>>({});
  useEffect(() => { try { setDone(JSON.parse(localStorage.getItem(`av_done_${id}`) ?? "{}")); } catch { /* nothing saved */ } }, [id]);
  const flip = (i: number) => { const d = { ...done, [i]: !done[i] }; setDone(d); localStorage.setItem(`av_done_${id}`, JSON.stringify(d)); };
  return (
    <ul className="grid gap-1.5">{items.map((x, i) => (
      <li key={x}><label className={cn("flex cursor-pointer gap-2.5 rounded-field p-1.5 hover:bg-emerald-50", done[i] && "text-muted line-through")}>
        <input type="checkbox" checked={!!done[i]} onChange={() => flip(i)} className="mt-1 size-4.5 shrink-0 accent-emerald" />{x}</label></li>))}
    </ul>
  );
}

function Days({ days, lang }: { days: { day: string; favourable: boolean }[]; lang: Lang }) {
  const { t } = useI18n();
  return (
    <ol className="mt-3 grid grid-cols-7 gap-1 text-center text-xs">{days.map((d) => (
      <li key={d.day} title={t(d.favourable ? "p.fav" : "p.not_fav")}>
        <span className={cn("mx-auto block h-7 rounded-[4px]", d.favourable ? "bg-red-500" : "bg-emerald-200")} />
        <span className="mt-0.5 block text-muted">{fmtDate(d.day, lang, { weekday: "narrow" })}</span>
      </li>))}
    </ol>
  );
}

function Tiles({ scan, plan: p, k, english }: { scan: Scan; plan: ScanPlan; k: Knowledge; english: Knowledge }) {
  const { t, lang } = useI18n();
  const feedIdx = (xs: string[]) => xs.map((x, i) => (FEEDING.test(x) ? i : -1)).filter((i) => i >= 0);
  const feeding = [...feedIdx(english.cultural).map((i) => k.cultural[i]), ...feedIdx(english.prevention).map((i) => k.prevention[i])].filter(Boolean);
  const sp = p.spread, rc = p.recent;
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <Tile icon={<Bug className="size-5" aria-hidden />} title={t("p.what")} tone="bg-rose-100 text-rose-700">
        {k.pathogen_type && <p className="mb-2 font-medium">{t("k.caused_by", { type: tr(t, "k.type.", k.pathogen_type) })}</p>}
        <Bullets items={k.symptoms} dot="bg-rose-500" />
      </Tile>
      <Tile icon={<CloudRain className="size-5" aria-hidden />} title={t("p.why")} tone="bg-sky-100 text-sky-700">
        <p>{k.environment}</p>
        {rc && rc.suitability !== "unavailable" ? <><p className="mt-3 font-medium">{t("p.recent", { n: rc.favourable_days ?? 0 })}</p>{rc.days && <Days days={rc.days} lang={lang} />}</> : p.location && <p className="mt-3 text-[15px] text-muted">{t("p.recent_na")}</p>}
      </Tile>
      <Tile icon={<TrendingUp className="size-5" aria-hidden />} title={t("p.spread")} tone="bg-orange-100 text-orange-700">
        {sp?.speed ? <>
          <div className="grid grid-cols-3 gap-1.5" role="img" aria-label={t(`p.speed.${sp.speed}`)}>
            {(["slow", "medium", "fast"] as const).map((s) => <div key={s} className={cn("rounded-field py-2 text-center font-semibold", s === sp.speed ? cn(SPEED[s], "text-white shadow") : "bg-line/50 text-muted")}>{t(`p.speed.${s}`)}</div>)}
          </div>
          <p className="mt-2 font-medium">{t("p.speed_note", { n: sp.favourable_days ?? 0 })}</p>
          {sp.days && <Days days={sp.days} lang={lang} />}
        </> : <p className="text-muted">{p.location ? (p.weather_error ? t("p.weather_off") : t("p.spread_na")) : t("p.no_location")}</p>}
        <p className="mt-3 font-medium">{t("p.how_spreads")}</p><p className="text-[15px]">{k.transmission}</p>
      </Tile>
      {k.cultural.length > 0 && <Tile icon={<CheckCircle2 className="size-5" aria-hidden />} title={t("p.do")} tone="bg-emerald-100 text-emerald-700"><Checklist items={k.cultural} id={`${scan.id}_do`} /></Tile>}
      {k.organic.length > 0 && <Tile icon={<Leaf className="size-5" aria-hidden />} title={t("p.organic")} tone="bg-lime-100 text-lime-700"><Bullets items={k.organic} dot="bg-lime-500" /></Tile>}
      {k.prevention.length > 0 && <Tile icon={<ShieldCheck className="size-5" aria-hidden />} title={t("p.prevent")} tone="bg-teal-100 text-teal-700"><Checklist items={k.prevention} id={`${scan.id}_prevent`} /></Tile>}
      <Tile icon={<Sprout className="size-5" aria-hidden />} title={t("p.fert")} tone="bg-amber-100 text-amber-700">
        {feeding.length ? <Bullets items={feeding} dot="bg-amber-500" /> : <p>{t("p.fert_none")}</p>}
        <p className="mt-3">{t("p.fert_soil")}</p>
        <a href="https://soilhealth.dac.gov.in/" target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 font-medium text-emerald underline underline-offset-3">{t("p.fert_link")}<ExternalLink className="size-3.5" aria-hidden /></a>
      </Tile>
      <Tile icon={<FlaskConical className="size-5" aria-hidden />} title={t("p.chem")} tone="bg-violet-100 text-violet-700">
        <SprayList chemical={k.chemical} />
      </Tile>
      <CheckAgain scan={scan} days={p.urgency.check_again_days} />
    </div>
  );
}

function CheckAgain({ scan, days }: { scan: Scan; days: number }) {
  const { t, lang } = useI18n();
  const on = new Date(new Date(scan.captured_at).getTime() + days * 86400000).toISOString();
  return (
    <Tile icon={<CalendarClock className="size-5" aria-hidden />} title={t("p.check")} tone="bg-indigo-100 text-indigo-700">
      <p className="text-lg font-semibold">{t("p.check_on", { date: fmtDate(on, lang, { weekday: "long", day: "numeric", month: "long" }), n: days })}</p>
      <p className="mt-1 text-muted">{t("p.check_tip")}</p>
    </Tile>
  );
}

function SprayPlanner({ plan: p, healthy }: { plan: ScanPlan; healthy: boolean }) {
  const { t, lang } = useI18n();
  const s = p.spray;
  return (
    <div className="overflow-hidden rounded-field border border-line bg-paper shadow-xs">
      <h2 className="flex items-center gap-2 bg-linear-to-r from-emerald-700 to-teal-600 px-5 py-3 text-xl font-bold text-white"><IndianRupee className="size-5" aria-hidden />{t("p.spray_title")}</h2>
      <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-2">
        {!healthy && (
          <div>
            <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Timer className="size-5 text-emerald" aria-hidden />{t("p.windows")}</h3>
            {!p.location ? <p className="text-muted">{t("p.no_location")}</p> : !s ? <p className="text-muted">{t("p.weather_off")}</p> : <>
              {s.windows.length ? <ul className="grid gap-2">{s.windows.map((w) => (
                <li key={w.day + w.start} className="flex flex-wrap items-center justify-between gap-2 rounded-field border-l-4 border-emerald-500 bg-emerald-50 px-3 py-2">
                  <span className="font-semibold">{fmtDate(w.day, lang, { weekday: "short", day: "numeric", month: "short" })}</span>
                  <span className="tabular">{t("p.window", { start: w.start, end: w.end })}</span>
                  <span className="tabular flex items-center gap-1 text-[15px] text-muted"><Wind className="size-4" aria-hidden />{num(w.max_wind_kmh, lang)} km/h · {num(w.max_temp_c, lang)} °C</span>
                </li>))}</ul>
                : <p className="rounded-field bg-amber-50 p-3 text-amber-900">{t("p.windows_none")}</p>}
              {s.next_rain && <p className="mt-2 flex items-start gap-2 rounded-field bg-sky-50 p-3 text-sky-900"><CloudRain className="mt-0.5 size-4 shrink-0" aria-hidden />{t("p.rain_next", { when: new Date(s.next_rain.time).toLocaleString(lang === "en" ? "en-IN" : `${lang}-IN`, { weekday: "short", hour: "numeric" }), mm: num(s.next_rain.rain_mm, lang, 1) })}</p>}
              <p className="mt-2 text-sm text-muted">{t("p.spray_rules", { wind: s.rules.max_wind_kmh, temp: s.rules.max_temp_c, dry: s.rules.dry_hours_after })}</p>
            </>}
          </div>
        )}
        <MandiCard plan={p} />
        {!healthy && <Calculator plan={p} className="lg:col-span-2" />}
      </div>
    </div>
  );
}

function MandiCard({ plan: p }: { plan: ScanPlan }) {
  const { t, lang } = useI18n();
  const m = p.market;
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Store className="size-5 text-emerald" aria-hidden />{t("p.price")}{m.available && <span className="font-normal text-muted">· {m.commodity}</span>}</h3>
      {!m.available ? <p className="rounded-field bg-amber-50 p-3 text-amber-900">{tr(t, "p.price_na.", m.reason)}</p> : <>
        <div className="rounded-field bg-linear-to-br from-amber-50 to-orange-100 p-4">
          <p className="tabular text-4xl font-bold text-orange-900">{money(m.median_modal, lang)} <span className="text-lg font-medium">{t("p.per_q")}</span></p>
          <p className="tabular font-medium text-orange-900">{t("p.per_kg", { price: money(m.median_modal / 100, lang, 1) })}</p>
          <p className="mt-1 text-[15px] text-orange-950/80">{t("p.price_from", { n: m.markets, where: m.state ?? t("p.india"), date: fmtDate(m.arrival_date, lang) })}</p>
          <p className="tabular text-[15px] text-orange-950/80">{t("p.range", { low: money(m.low_modal, lang), high: money(m.high_modal, lang) })}</p>
        </div>
        <ul className="tabular mt-2 grid gap-1 text-[15px]">{m.nearby.map((x) => (
          <li key={x.market + x.district} className="flex justify-between gap-3 border-b border-line/70 py-1"><span>{x.market} <span className="text-muted">({x.district}{p.farm?.district && x.district.toLowerCase() === p.farm.district.toLowerCase() ? `, ${t("p.your_district")}` : ""})</span></span><span className="font-medium">{money(x.modal_price, lang)}</span></li>))}
        </ul>
        <p className="mt-2 text-sm text-muted">{t("p.source", { source: m.source })}</p>
      </>}
      {p.crop && <Link href={`/sell?crop=${encodeURIComponent(p.crop)}`} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-field bg-linear-to-r from-amber-500 to-orange-600 px-4 font-semibold text-white shadow-sm hover:from-amber-600 hover:to-orange-700"><Trophy className="size-4" aria-hidden />{t("bm.go_sell")}</Link>}
    </div>
  );
}

/** The harvest in quintals: without the disease, if sprayed and if not sprayed. */
function Harvest({ r }: { r: NonNullable<ReturnType<typeof sprayMath>> }) {
  const { t, lang } = useI18n();
  const h = r.harvest, q = (n: number) => t("p.quintals", { n: num(n, lang, 1) });
  const rows = [{ k: "p.h.full", v: h.full, c: "bg-emerald-600" }, { k: "p.h.spray", v: h.sprayed, c: "bg-sky-500" }, { k: "p.h.nospray", v: h.unsprayed, c: "bg-red-500" }] as const;
  return (
    <div className="mt-3 rounded-field border border-line bg-paper p-3">
      <p className="flex items-center gap-2 font-semibold"><Wheat className="size-5 text-amber-600" aria-hidden />{t("p.harvest")}</p>
      <ul className="tabular mt-2 grid gap-2">{rows.map((x) => (
        <li key={x.k}><div className="flex justify-between gap-3 text-[15px]"><span>{t(x.k)}</span><span className="font-semibold">{q(x.v)}</span></div>
          <div aria-hidden className="mt-0.5 h-2.5 overflow-hidden rounded-full bg-line/50"><div className={cn("h-full rounded-full", x.c)} style={{ width: `${h.full ? Math.max(1, (x.v / h.full) * 100) : 0}%` }} /></div></li>))}
      </ul>
      <p className="mt-2 text-[15px] text-muted">{t("p.h.note", { lost: num(h.full - h.unsprayed, lang, 1), saved: num(h.sprayed - h.unsprayed, lang, 1) })}</p>
    </div>
  );
}

type Form = Record<"acres" | "yieldPerAcre" | "pricePerQuintal" | "costPerAcre" | "sprays" | "lossPercent" | "effectPercent", string>;

function Calculator({ plan: p, className }: { plan: ScanPlan; className?: string }) {
  const { t, lang } = useI18n();
  const key = `av_spray_${p.crop ?? "crop"}`;
  const start = (): Form => ({
    acres: p.farm?.area_ha ? toAcres(p.farm.area_ha * 10000).toFixed(2) : "", yieldPerAcre: p.farm?.usual_yield_q_per_acre ? String(p.farm.usual_yield_q_per_acre) : "", pricePerQuintal: p.market.available ? String(p.market.median_modal) : "",
    costPerAcre: "", sprays: "1", lossPercent: String(p.calculator.starting_loss_percent), effectPercent: String(p.calculator.starting_effectiveness_percent),
  });
  const [f, setF] = useState<Form>(start);
  // The farmer's own costs and harvest are remembered for this crop; price, area and the starting guesses come fresh from each scan.
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem(key) ?? "{}"); setF((x) => ({ ...x, ...(s.yieldPerAcre && { yieldPerAcre: s.yieldPerAcre }), ...(s.costPerAcre && { costPerAcre: s.costPerAcre }), ...(s.sprays && { sprays: s.sprays }) })); } catch { /* nothing saved */ } }, [key]);
  const set = (k: keyof Form, v: string) => { const n = { ...f, [k]: v }; setF(n); if (["yieldPerAcre", "costPerAcre", "sprays"].includes(k)) localStorage.setItem(key, JSON.stringify({ yieldPerAcre: n.yieldPerAcre, costPerAcre: n.costPerAcre, sprays: n.sprays })); };
  const r = sprayMath(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v)])) as Parameters<typeof sprayMath>[0]);
  const input = (k: keyof Form, label: string, max?: number) => (
    <Field label={label}>{(a) => <Input {...a} type="number" inputMode="decimal" min={0} max={max} step="any" value={f[k]} onChange={(e) => set(k, e.target.value)} className="tabular" />}</Field>
  );
  const bars = r ? [{ k: "p.value", v: r.value, c: "bg-emerald-600" }, { k: "p.loss", v: r.loss, c: "bg-red-500" }, { k: "p.saved", v: r.saved, c: "bg-sky-500" }, { k: "p.cost", v: r.cost, c: "bg-violet-500" }] as const : [];
  return (
    <div className={cn("rounded-field border-2 border-emerald-200 bg-emerald-50/40 p-4", className)}>
      <h3 className="text-xl font-bold">{t("p.calc")}</h3>
      <p className="mb-3 text-muted">{t("p.calc_intro")}</p>
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="grid content-start gap-3 sm:grid-cols-2">
          {input("acres", t("p.f.acres"))}{input("yieldPerAcre", t("p.f.yield"))}{input("pricePerQuintal", t("p.f.price"))}{input("costPerAcre", t("p.f.cost"))}
          {input("sprays", t("p.f.sprays"), 20)}{input("lossPercent", t("p.f.loss"), 100)}{input("effectPercent", t("p.f.effect"), 100)}
          <p className="text-sm text-muted sm:col-span-2">{t("p.guess_note")}</p>
        </div>
        <div aria-live="polite">
          {!r ? <p className="rounded-field bg-paper p-4 text-muted">{t("p.need")}</p> : <>
            <div className={cn("rounded-field p-4 text-white", r.worth ? "bg-linear-to-br from-emerald-600 to-green-800" : "bg-linear-to-br from-rose-600 to-red-800")}>
              <p className="flex items-center gap-2 text-2xl font-bold">{r.worth ? <CheckCircle2 aria-hidden /> : <AlertTriangle aria-hidden />}{t(r.worth ? "p.worth" : "p.not_worth")}</p>
              <p className="tabular mt-1 text-3xl font-bold">{r.net >= 0 ? "+" : "−"}{money(Math.abs(r.net), lang)}</p>
              <p className="opacity-95">{t(r.worth ? "p.worth_note" : "p.not_worth_note", { money: money(Math.abs(r.net), lang) })}</p>
            </div>
            <Harvest r={r} />
            <ul className="tabular mt-3 grid gap-2">{bars.map((b) => (
              <li key={b.k}><div className="flex justify-between text-[15px]"><span>{t(b.k)}</span><span className="font-semibold">{money(b.v, lang)}</span></div>
                <div aria-hidden className="mt-0.5 h-2.5 overflow-hidden rounded-full bg-line/50"><div className={cn("h-full rounded-full", b.c)} style={{ width: `${r.value ? Math.max(1, (b.v / r.value) * 100) : 0}%` }} /></div></li>))}
            </ul>
            {r.breakEvenLoss != null && r.breakEvenLoss <= 100 && <p className="mt-3 font-medium">{t("p.break_even", { n: num(r.breakEvenLoss, lang, 1) })}</p>}
            {r.returnPerRupee != null && <p className="text-[15px] text-muted">{t("p.return", { x: money(r.returnPerRupee, lang, 2) })}</p>}
          </>}
        </div>
      </div>
    </div>
  );
}

