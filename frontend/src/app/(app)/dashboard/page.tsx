"use client";
import { ArrowRight, Bell, Bug, CalendarDays, CheckCircle2, CloudRain, CloudSun, Droplets, IndianRupee, Leaf, MapPin, ScanLine, ShieldAlert, Sprout, Store, Sun, Thermometer, Trophy, Wind } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { NeedsFarm, labelName, noteText } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { ErrorNote, Loading, PageHead, Panel, PanelTitle } from "@/components/ui/misc";
import { media, useApi } from "@/lib/api";
import { useFarm } from "@/lib/farm";
import { acres, fmtDate, fmtTime, money, num } from "@/lib/format";
import { cropName, useI18n } from "@/lib/i18n";
import { season, sprayDay } from "@/lib/season";
import type { Dashboard, Risk, Weather } from "@/lib/types";
import { cn } from "@/lib/utils";

const RISK = { high: "bg-red-500", moderate: "bg-amber-500", low: "bg-emerald-500", unavailable: "bg-slate-300" } as const;
const RISK_CHIP = { high: "bg-red-100 text-red-800", moderate: "bg-amber-100 text-amber-900", low: "bg-emerald-100 text-emerald-800", unavailable: "bg-slate-100 text-slate-600" } as const;
const RANK = { high: 3, moderate: 2, low: 1, unavailable: 0 } as const;

export default function Page() {
  const { t, lang } = useI18n();
  const { profile, farm } = useFarm();
  const { data, error, reload } = useApi<Dashboard>("/dashboard");
  const title = profile?.full_name ? t("d.hello", { name: profile.full_name }) : t("d.title");
  if (error && !data) return <><PageHead title={t("d.title")} /><ErrorNote error={error} retry={reload} /></>;
  if (!data) return <Loading />;
  if (!data.farms.length) return <><PageHead title={title} /><NeedsFarm /></>;
  const f = data.finance, st = data.stats;
  const area = data.farms.reduce((s, x) => s + x.area_m2, 0);
  const crops = [...new Set(data.farms.map((x) => x.crop).filter(Boolean) as string[])];
  const profit = f.revenue - f.expenses;
  const healthyPct = st.scans_30d ? Math.round((st.healthy_30d / st.scans_30d) * 100) : null;
  return (
    <>
      <PageHead title={title}>
        <Button asChild variant="outline"><Link href="/sell"><Store aria-hidden />{t("nav.sell")}</Link></Button>
        <Button asChild><Link href="/scan"><ScanLine aria-hidden />{t("d.new_scan")}</Link></Button>
      </PageHead>

      {/* Summary banner */}
      <section className="relative mb-4 overflow-hidden rounded-field bg-linear-to-br from-forest via-emerald-700 to-teal-700 p-5 text-white shadow-md sm:p-6">
        <div aria-hidden className="pointer-events-none absolute -top-20 -right-16 size-72 rounded-full bg-lime-300/20 blur-3xl" />
        <p className="relative flex items-center gap-2 text-white/80"><CalendarDays className="size-4" aria-hidden />{fmtDate(new Date().toISOString(), lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        <p className="relative mt-1 text-2xl font-bold sm:text-3xl">{t("dx.summary", { farms: data.farms.length, acres: num(acres(area), lang, 1) })}</p>
        <div className="relative mt-3 flex flex-wrap gap-2">
          {crops.length ? crops.map((c) => <span key={c} className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[15px] font-medium"><Sprout className="size-4" aria-hidden />{cropName(t, c)}</span>)
            : <Link href="/farm" className="rounded-full bg-white/15 px-3 py-1 text-[15px] font-medium underline-offset-4 hover:underline">{t("fm.no_crops")}</Link>}
          {data.alerts.length > 0 && <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-1 text-[15px] font-semibold text-amber-950"><Bell className="size-4" aria-hidden />{t("dx.alerts_n", { n: data.alerts.length })}</span>}
        </div>
      </section>

      {/* Numbers */}
      <ul className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile icon={ScanLine} c="from-sky-50 to-sky-100 text-sky-950" i="bg-sky-500" label={t("dx.scans_month")} value={num(st.scans_month, lang)} sub={t("dx.scans_total", { n: st.scans_total })} />
        <Tile icon={CheckCircle2} c="from-emerald-50 to-emerald-100 text-emerald-950" i="bg-emerald-500" label={t("dx.healthy")} value={healthyPct == null ? "–" : `${healthyPct}%`} sub={t("dx.last30", { n: st.scans_30d })} />
        <Tile icon={Bug} c="from-rose-50 to-rose-100 text-rose-950" i="bg-rose-500" label={t("dx.diseased")} value={num(st.diseased_30d, lang)} sub={t("dx.diseased_sub")} />
        <Tile icon={IndianRupee} c={profit < 0 ? "from-red-50 to-red-100 text-red-950" : "from-amber-50 to-amber-100 text-amber-950"} i={profit < 0 ? "bg-red-500" : "bg-amber-500"} label={t("dx.profit_year")} value={f.has_records ? money(profit, lang) : "–"} sub={f.has_records ? t("dx.from_records") : t("dx.no_records")} />
      </ul>

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <Panel className="lg:col-span-2">
          <PanelTitle action={<Link href="/farm" className="text-[15px] font-semibold text-forest hover:underline">{t("nav.farm")} →</Link>}>{t("d.farms")}</PanelTitle>
          <ul className="grid gap-3">{data.farms.map((x) => <FarmCard key={x.id} x={x} />)}</ul>
        </Panel>
        {farm && <WeatherNow id={farm.id} name={farm.name} />}

        <Panel className="lg:col-span-2">
          <PanelTitle action={<Link href="/scan" className="text-[15px] font-semibold text-forest hover:underline">{t("d.new_scan")} →</Link>}>{t("d.scans")}</PanelTitle>
          {!data.recent_scans.length ? <p className="text-muted">{t("d.no_scans")}</p> : <ul className="grid gap-2">{data.recent_scans.map((s) => {
            const sick = s.status === "completed" && s.diseases.length > 0, ok = s.status === "completed" && !s.diseases.length;
            return (
              <li key={s.id}><Link href={`/scan?id=${s.id}`} className={cn("flex items-center gap-4 rounded-field border-l-4 bg-paper p-2 hover:bg-emerald-soft/60", sick ? "border-rose-500" : ok ? "border-emerald-500" : "border-slate-300")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.thumbnail_url && s.status !== "failed" ? <img src={media(s.thumbnail_url)} alt="" className="size-16 shrink-0 rounded-field object-cover" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : <span className="grid size-16 shrink-0 place-items-center rounded-field bg-ivory"><ScanLine className="size-6 text-muted" aria-hidden /></span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{s.status === "completed" ? (sick ? s.diseases.map(labelName).join(", ") : t("d.no_disease")) : t(s.status === "failed" ? "s.failed" : s.status === "queued" ? "s.queued" : "s.processing")}</p>
                  <p className="text-[15px] text-muted">{[s.farm_name ?? t("c.no_farm"), fmtTime(s.captured_at, lang)].join(" · ")}</p>
                </div>
                {s.max_severity != null && <span className={cn("tabular shrink-0 rounded-full px-2.5 py-1 text-sm font-semibold", s.max_severity >= 15 ? "bg-red-100 text-red-800" : s.max_severity >= 5 ? "bg-orange-100 text-orange-800" : "bg-amber-50 text-amber-800")}>{t("d.severity", { n: num(s.max_severity, lang, 1) })}</span>}
              </Link></li>);
          })}</ul>}
        </Panel>
        {farm ? <RiskWeek id={farm.id} name={farm.name} /> : <div />}

        <Panel>
          <PanelTitle sub={t("dx.found_sub")}><span className="inline-flex items-center gap-2"><Bug className="size-5 text-rose-600" aria-hidden />{t("dx.found")}</span></PanelTitle>
          {!st.top_diseases.length ? <p className="flex items-center gap-2 text-emerald-800"><Leaf className="size-5" aria-hidden />{t("dx.found_none")}</p> : (
            <ul className="grid gap-2.5">{st.top_diseases.map((d) => (
              <li key={d.label}><div className="flex justify-between gap-3"><span className="font-medium">{labelName(d.label)} <span className="text-muted">· {cropName(t, d.label.split("__")[0])}</span></span><span className="tabular text-muted">{t("dx.scans_n", { n: d.scans })}</span></div>
                <div aria-hidden className="mt-1 h-2 overflow-hidden rounded-full bg-line/40"><div className="h-full rounded-full bg-linear-to-r from-rose-400 to-red-600" style={{ width: `${(d.scans / st.top_diseases[0].scans) * 100}%` }} /></div></li>))}
            </ul>)}
        </Panel>
        <Panel>
          <PanelTitle><span className="inline-flex items-center gap-2"><IndianRupee className="size-5 text-amber-600" aria-hidden />{t("d.finance")}</span></PanelTitle>
          {!f.has_records ? <p className="text-muted">{t("d.no_finance")}</p> : <>
            <Money label={t("d.revenue")} value={f.revenue} max={Math.max(f.revenue, f.expenses)} c="bg-emerald-500" />
            <Money label={t("d.expenses")} value={f.expenses} max={Math.max(f.revenue, f.expenses)} c="bg-orange-400" />
            <div className="tabular mt-3 flex justify-between border-t border-line pt-3 text-lg font-semibold"><span>{t("d.profit")}</span><span className={profit < 0 ? "text-danger" : "text-emerald-700"}>{money(profit, lang)}</span></div>
          </>}
          <Button asChild variant="outline" size="sm" className="mt-4"><Link href="/finance">{t("nav.finance")}</Link></Button>
        </Panel>
        <Panel>
          <PanelTitle><span className="inline-flex items-center gap-2"><Bell className="size-5 text-amber-500" aria-hidden />{t("d.alerts")}</span></PanelTitle>
          {!data.alerts.length ? <p className="text-muted">{t("d.no_alerts")}</p> : <ul className="grid gap-3">{data.alerts.map((a) => <li key={a.id} className="border-l-4 border-amber-400 pl-3"><Link href={a.link ?? "/dashboard"} className="font-medium hover:text-emerald hover:underline">{noteText(t, a, lang)}</Link><p className="text-sm text-muted">{fmtTime(a.created_at, lang)}</p></li>)}</ul>}
        </Panel>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-3">
          <Cta href="/scan" icon={ScanLine} c="from-emerald-600 to-forest" title={t("d.cta_title")} text={t("d.cta_text")} button={t("d.new_scan")} />
          <Cta href="/sell" icon={Trophy} c="from-amber-500 via-orange-500 to-rose-500" title={t("dx.sell_title")} text={t("dx.sell_text")} button={t("nav.sell")} />
        </div>
      </div>
    </>
  );
}

function Tile({ icon: I, c, i, label, value, sub }: { icon: typeof Sun; c: string; i: string; label: string; value: string; sub: string }) {
  return (
    <li className={cn("flex min-w-0 items-center gap-3 rounded-field bg-linear-to-br p-4", c)}>
      <span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-full text-white shadow-sm", i)}><I className="size-5" /></span>
      <div className="min-w-0"><p className="text-sm font-medium opacity-80">{label}</p><p className="tabular truncate text-2xl font-bold">{value}</p><p className="truncate text-sm opacity-75">{sub}</p></div>
    </li>
  );
}

function Money({ label, value, max, c }: { label: string; value: number; max: number; c: string }) {
  const { lang } = useI18n();
  return <div className="mb-2"><div className="tabular flex justify-between"><span>{label}</span><span className="font-medium">{money(value, lang)}</span></div><div aria-hidden className="mt-1 h-2.5 overflow-hidden rounded-full bg-line/40"><div className={cn("h-full rounded-full", c)} style={{ width: `${max ? Math.max(2, (value / max) * 100) : 0}%` }} /></div></div>;
}

function Cta({ href, icon: I, c, title, text, button }: { href: string; icon: typeof Sun; c: string; title: string; text: string; button: string }) {
  return (
    <section className={cn("flex flex-col justify-center gap-3 rounded-field bg-linear-to-br p-5 text-white shadow-md sm:p-6", c)}>
      <p className="flex items-center gap-2 text-2xl font-semibold"><I aria-hidden />{title}</p>
      <p className="max-w-prose text-white/90">{text}</p>
      <Button asChild variant="light" className="w-fit"><Link href={href}>{button}</Link></Button>
    </section>
  );
}

function FarmCard({ x }: { x: Dashboard["farms"][number] }) {
  const { t, lang } = useI18n();
  const s = season(x.planting_date, x.expected_harvest_date);
  const sick = (x.last_scan_diseases ?? []).length > 0;
  return (
    <li>
      <Link href="/farm" className="block rounded-field border border-line bg-paper p-4 transition hover:border-emerald-300 hover:bg-emerald-soft/40">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-lg font-semibold">{x.name}</p>
            <p className="flex items-center gap-1 text-[15px] text-muted"><MapPin className="size-4" aria-hidden />{[x.village, x.district].filter(Boolean).join(", ") || t("dx.no_place")} · {num(acres(x.area_m2), lang, 2)} {t("c.acres")}</p>
          </div>
          <ArrowRight className="size-5 text-emerald" aria-hidden />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5 text-sm">
          {x.crop ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 font-medium text-emerald-900"><Sprout className="size-3.5" aria-hidden />{cropName(t, x.crop)}{x.variety && ` (${x.variety})`}</span>
            : <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">{t("fm.no_crops")}</span>}
          {x.growth_stage && <span className="rounded-full bg-lime-100 px-2.5 py-1 font-medium text-lime-900">{t(`fm.g.${x.growth_stage as "seedling"}`)}</span>}
          {x.last_scan_at ? <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium", sick ? "bg-rose-100 text-rose-800" : "bg-emerald-50 text-emerald-800")}>{sick ? <Bug className="size-3.5" aria-hidden /> : <CheckCircle2 className="size-3.5" aria-hidden />}{sick ? (x.last_scan_diseases ?? []).map(labelName).join(", ") : t("d.no_disease")} · {fmtDate(x.last_scan_at, lang, { day: "numeric", month: "short" })}</span>
            : <span className="rounded-full bg-sky-50 px-2.5 py-1 font-medium text-sky-800">{t("dx.never_scanned")}</span>}
          <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">{t("dx.scans_n", { n: x.scan_count })}</span>
        </div>
        {s && <div className="mt-3">
          <div className="tabular flex justify-between text-sm text-muted"><span>{t("dx.day_n", { n: s.days })}</span><span>{s.left == null ? t("dx.no_harvest_date") : s.left > 0 ? t("dx.days_left", { n: s.left }) : t("dx.harvest_due")}</span></div>
          {s.pct != null && <div aria-hidden className="mt-1 h-2.5 overflow-hidden rounded-full bg-line/40"><div className="h-full rounded-full bg-linear-to-r from-lime-400 via-emerald-500 to-amber-500" style={{ width: `${Math.max(3, s.pct)}%` }} /></div>}
        </div>}
      </Link>
    </li>
  );
}

function WeatherNow({ id, name }: { id: string; name: string }) {
  const { t, lang } = useI18n();
  const { data, error, reload } = useApi<Weather>(`/farms/${id}/weather`);
  const ahead = data?.days.filter((d) => d.day >= data.today).slice(0, 5) ?? [];
  return (
    <section className="overflow-hidden rounded-field bg-linear-to-br from-sky-500 via-sky-600 to-indigo-700 p-4 text-white shadow-md sm:p-5">
      <p className="flex items-center justify-between gap-2 font-semibold"><span className="text-xl">{t("d.weather")}</span><span className="truncate text-sm font-normal text-white/80">{name}</span></p>
      {error ? <ErrorNote error={error} retry={reload} className="mt-3" /> : !data ? <Loading className="text-white/80" /> : <>
        <div className="mt-2 flex items-center gap-3">
          {data.current.rainfall_mm > 0 ? <CloudRain className="size-12" aria-hidden /> : <CloudSun className="size-12" aria-hidden />}
          <p className="tabular text-5xl font-bold">{num(data.current.temperature, lang)}°</p>
        </div>
        <div className="tabular mt-2 flex flex-wrap gap-2 text-sm">
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1"><Droplets className="size-3.5" aria-hidden />{num(data.current.humidity, lang)}%</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1"><Wind className="size-3.5" aria-hidden />{num(data.current.wind_speed, lang)} km/h</span>
        </div>
        <ul className="tabular mt-4 grid gap-1.5 rounded-field bg-white/10 p-2">{ahead.map((d) => (
          <li key={d.day} className="grid grid-cols-[1fr_auto_auto] items-center gap-2 text-[15px]">
            <span className="flex items-center gap-1.5">{d.rainfall_mm >= 1 ? <CloudRain className="size-4" aria-hidden /> : <Sun className="size-4 text-amber-200" aria-hidden />}{d.day === data.today ? t("c.today") : fmtDate(d.day, lang, { weekday: "short" })}</span>
            <span className="flex items-center gap-0.5"><Thermometer className="size-3.5 opacity-70" aria-hidden />{num(d.temp_min, lang)}–{num(d.temp_max, lang)}°</span>
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", sprayDay(d) ? "bg-emerald-300 text-emerald-950" : "bg-white/20")}>{sprayDay(d) ? t("dx.spray_ok") : `${num(d.rainfall_mm, lang, 1)} mm`}</span>
          </li>))}
        </ul>
        <p className="mt-2 text-xs text-white/75">{t("dx.spray_note")}</p>
      </>}
    </section>
  );
}

function RiskWeek({ id, name }: { id: string; name: string }) {
  const { t } = useI18n();
  const { data: r, error } = useApi<Risk>(`/farms/${id}/risk`);
  let body: ReactNode;
  if (error) body = <p className="text-muted">{t("dx.risk_na")}</p>;
  else if (!r) body = <Loading />;
  else if (!r.available) body = <p className="text-muted">{t("dx.risk_need_crop")}</p>;
  else {
    const top = [...r.diseases].sort((a, b) => RANK[b.horizons["7"].suitability] - RANK[a.horizons["7"].suitability]).slice(0, 4);
    body = (
      <ul className="grid gap-2.5">{top.map((d) => {
        const a = d.horizons["7"];
        return (
          <li key={d.label}>
            <div className="flex items-center justify-between gap-2"><span className="font-medium">{d.name}</span><span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", RISK_CHIP[a.suitability])}>{t(`r.s.${a.suitability}`)}</span></div>
            {a.total_days ? <div aria-hidden className="mt-1 h-2 overflow-hidden rounded-full bg-line/40"><div className={cn("h-full rounded-full", RISK[a.suitability])} style={{ width: `${Math.max(3, ((a.favourable_days ?? 0) / a.total_days) * 100)}%` }} /></div> : null}
          </li>);
      })}</ul>);
  }
  return (
    <Panel className="border-red-100 bg-linear-to-b from-red-50/70 to-paper">
      <PanelTitle sub={`${name} · ${t("dx.next7")}`}><span className="inline-flex items-center gap-2"><ShieldAlert className="size-5 text-red-600" aria-hidden />{t("dx.risk")}</span></PanelTitle>
      {body}
      <Button asChild variant="outline" size="sm" className="mt-4"><Link href="/risk">{t("nav.risk")}</Link></Button>
    </Panel>
  );
}
