"use client";
import { Globe, IndianRupee, Layers, LocateFixed, MapPin, Navigation, Pencil, Scale, Store, Sunrise, TrendingDown, TrendingUp, Trophy, Truck, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import { FarmPicker } from "@/components/app-shell";
import { Check, Field, Input, Select } from "@/components/ui/form";
import { ErrorNote, Notice, PageHead, Panel, PanelTitle } from "@/components/ui/misc";
import { useApi } from "@/lib/api";
import { useFarm } from "@/lib/farm";
import { fmtDate, money, num } from "@/lib/format";
import { cropName, tr, useI18n, type T } from "@/lib/i18n";
import { DEFAULT_COSTS, mandiKey, rankMandis, type BestMandi, type Costs, type Net, type Ranked } from "@/lib/mandi";
import type { Farm } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATES = ["Karnataka", "Andhra Pradesh", "Telangana", "Tamil Nadu", "Kerala", "Maharashtra", "Goa", "Gujarat", "Madhya Pradesh", "Rajasthan", "Uttar Pradesh", "Punjab", "Haryana", "Bihar", "West Bengal", "Odisha", "Chattisgarh", "Jharkhand"];
const NEIGHBOURS: Record<string, number> = { Karnataka: 7, "Tamil Nadu": 5, Kerala: 3, "Andhra Pradesh": 6, Telangana: 5, Maharashtra: 7, Goa: 3 };
/** Colours of the four parts of the sale value, used in the bars and their legend. */
const PART = { take: "bg-emerald-500", transport: "bg-orange-400", commission: "bg-violet-500", loading: "bg-slate-400" } as const;
const MEDAL = ["bg-linear-to-br from-amber-300 to-yellow-500 text-amber-950 ring-amber-200", "bg-linear-to-br from-slate-200 to-slate-400 text-slate-900 ring-slate-100", "bg-linear-to-br from-orange-300 to-amber-700 text-white ring-orange-200"];
const FARMERS_MARKET = /uzhavar|rythu|raitha|farmers/i;
const SHOW = 8;

function useStored<V>(key: string, initial: V) {
  const [v, setV] = useState<V>(initial);
  useEffect(() => { try { const s = localStorage.getItem(key); if (s) setV((p) => (typeof p === "object" && p && !Array.isArray(p) ? { ...p, ...JSON.parse(s) } : JSON.parse(s))); } catch { /* ignore broken values */ } }, [key]);
  const set = (n: V) => { setV(n); try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* private mode */ } };
  return [v, set] as const;
}

export default function Page() {
  const { t } = useI18n();
  const { farms, farm } = useFarm();
  return (
    <>
      <PageHead title={t("bm.title")} intro={t("bm.intro")}><FarmPicker /></PageHead>
      {farms.error && !farms.data ? <ErrorNote error={farms.error} retry={farms.reload} /> : farms.data && <Sell key={farm?.id ?? "none"} farm={farm ?? null} />}
    </>
  );
}

type Origin = { lat: number; lon: number } | null;

function Sell({ farm }: { farm: Farm | null }) {
  const { t, lang } = useI18n();
  const crops = useApi<{ crop: string; commodity: string }[]>("/markets/crops");
  const [crop, setCrop] = useStored<string>("mandi.crop", "");
  const [costs, setCosts] = useStored<Costs>("mandi.costs", DEFAULT_COSTS);
  const [km, setKm] = useStored<Record<string, number>>("mandi.km", {});
  const [state, setState] = useStored<string>("mandi.state", "Karnataka");
  const [here, setHere] = useState<Origin>(null);
  const [locating, setLocating] = useState<"idle" | "busy" | "denied">("idle");

  // A link from the scan summary can say which crop and how many quintals.
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const c = p.get("crop"), q = Number(p.get("q"));
    if (c) setCrop(c);
    if (q > 0) setCosts({ ...JSON.parse(localStorage.getItem("mandi.costs") || "null") ?? DEFAULT_COSTS, qty: Math.round(q * 10) / 10 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const list = crops.data ?? [];
  const chosen = list.some((x) => x.crop === crop) ? crop : list.some((x) => x.crop === farm?.active_cycle?.crop) ? farm!.active_cycle!.crop : list.length ? "tomato" : "";

  const where = farm ? `&farm_id=${farm.id}` : here ? `&lat=${here.lat.toFixed(4)}&lon=${here.lon.toFixed(4)}&state=${encodeURIComponent(state)}` : `&state=${encodeURIComponent(state)}`;
  const data = useApi<BestMandi>(chosen ? `/markets/best?crop=${chosen}${where}` : null);
  const d = data.data;
  const { ranked, unknown } = useMemo(() => (d?.available ? rankMandis(d.markets, costs, km) : { ranked: [], unknown: [] }), [d, costs, km]);
  const home = farm?.state ?? state;

  const locate = () => {
    if (!navigator.geolocation) return setLocating("denied");
    setLocating("busy");
    navigator.geolocation.getCurrentPosition((p) => { setHere({ lat: p.coords.latitude, lon: p.coords.longitude }); setLocating("idle"); }, () => setLocating("denied"), { timeout: 15000, maximumAge: 600000 });
  };

  return (
    <div className="grid gap-5">
      {/* Hero: what to sell, how much and from where */}
      <section className="relative overflow-hidden rounded-field bg-linear-to-br from-emerald-700 via-teal-700 to-cyan-800 p-5 text-white shadow-lg sm:p-7">
        <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 size-64 rounded-full bg-lime-300/20 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-20 left-10 size-56 rounded-full bg-cyan-300/20 blur-3xl" />
        <div className="relative grid gap-5 lg:grid-cols-[1.1fr_1fr] lg:items-end">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-sm font-medium"><Store className="size-4" aria-hidden />{t("bm.title")}</p>
            <h2 className="mt-3 text-3xl font-bold sm:text-4xl">{t("bm.hero")}</h2>
            <p className="mt-2 max-w-prose text-white/85">{t("bm.hero_sub")}</p>
            <p className="mt-3 flex flex-wrap items-center gap-2 text-[15px]">
              <span className="text-white/75">{t("bm.from")}:</span>
              {farm ? <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 font-medium"><MapPin className="size-4" aria-hidden />{t("bm.from_farm", { name: farm.name })}</span>
                : here ? <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 font-medium"><LocateFixed className="size-4" aria-hidden />{t("bm.my_location")}</span>
                : <button type="button" onClick={locate} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 font-semibold text-teal-800 hover:bg-lime-100"><LocateFixed className="size-4" aria-hidden />{locating === "busy" ? t("bm.locating") : t("bm.use_location")}</button>}
            </p>
            {locating === "denied" && <p className="mt-2 text-sm text-amber-100">{t("bm.location_denied")}</p>}
          </div>
          <div className="grid gap-3 rounded-field bg-white/95 p-4 text-ink shadow-md sm:grid-cols-2">
            <Field label={t("bm.crop")}>{(p) => (
              <Select {...p} value={chosen} onChange={(e) => setCrop(e.target.value)} disabled={!list.length}>
                {list.map((x) => [x.crop, cropName(t, x.crop)] as const).sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </Select>)}
            </Field>
            <Field label={t("bm.qty")} hint={t("bm.qty_kg", { kg: num(costs.qty * 100, lang) })}>{(p) => <Input {...p} type="number" inputMode="decimal" min={0.1} step="any" value={costs.qty || ""} onChange={(e) => setCosts({ ...costs, qty: Number(e.target.value) })} />}</Field>
            {!farm && <Field label={t("bm.state")} className="sm:col-span-2">{(p) => <Select {...p} value={state} onChange={(e) => setState(e.target.value)}>{STATES.map((s) => <option key={s}>{s}</option>)}</Select>}</Field>}
          </div>
        </div>
      </section>

      {crops.error && <ErrorNote error={crops.error} retry={crops.reload} />}
      {data.error && <ErrorNote error={data.error} retry={data.reload} />}
      {!d && !data.error && chosen && <Searching n={NEIGHBOURS[home] ?? 1} />}
      {d && !d.available && <Notice tone="warn">{tr(t, "bm.na.", d.reason)}</Notice>}
      {d?.available && <>
        {!d.origin && <Notice tone="info" action={!farm && <Link className="font-semibold underline underline-offset-4" href="/farm?new=1">{t("fm.new")}</Link>}>{t("bm.no_location")}</Notice>}
        {d.states_failed > 0 && <Notice tone="warn">{t("bm.states_failed", { n: d.states_failed })}</Notice>}
        {ranked[0] && <Winner best={ranked[0]} nearest={nearestOf(ranked)} costs={costs} />}
        <Stats d={d} t={t} />
        <div className="grid items-start gap-5 lg:grid-cols-[1fr_340px]">
          <div className="grid gap-5">
            {(d.origin || ranked.length > 0) && <Ranking ranked={ranked} costs={costs} homeDistrict={farm?.district ?? null} homeState={d.home_state} setKm={(k, v) => setKm({ ...km, [k]: v })} />}
            {unknown.length > 0 && <Unknown rows={d.origin ? unknown : [...unknown].sort((a, b) => b.modal_price - a.modal_price)} open={!d.origin} setKm={(k, v) => setKm({ ...km, [k]: v })} />}
          </div>
          <CostPanel costs={costs} set={setCosts} />
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <How d={d} />
          <Tips />
        </div>
      </>}
    </div>
  );
}

const nearestOf = (r: Ranked[]) => r.reduce<Ranked | null>((a, b) => (!a || (b.net!.km < a.net!.km) ? b : a), null);

function Searching({ n }: { n: number }) {
  const { t } = useI18n();
  return (
    <Panel role="status" className="overflow-hidden">
      <div className="flex items-center gap-4">
        <div aria-hidden className="relative h-12 w-28 shrink-0 overflow-hidden rounded-full bg-emerald-50">
          <Truck className="absolute top-3 size-6 animate-[drive_2.2s_linear_infinite] text-emerald-700" />
          <div className="absolute inset-x-0 bottom-2 h-0.5 bg-[repeating-linear-gradient(90deg,var(--color-emerald-300)_0_8px,transparent_8px_14px)]" />
        </div>
        <div><p className="font-semibold">{t("bm.loading", { n })}</p><p className="text-[15px] text-muted">{t("bm.loading_first")}</p></div>
      </div>
      <style>{"@keyframes drive{from{left:-28px}to{left:112px}}"}</style>
    </Panel>
  );
}

function Winner({ best, nearest, costs }: { best: Ranked; nearest: Ranked | null; costs: Costs }) {
  const { t, lang } = useI18n();
  const n = best.net!;
  const gain = nearest && nearest.key !== best.key ? n.takeHome - nearest.net!.takeHome : 0;
  const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${best.market}, ${best.district}, ${best.state}`)}`;
  return (
    <section className="relative overflow-hidden rounded-field bg-linear-to-br from-amber-400 via-orange-500 to-rose-500 p-5 text-white shadow-lg sm:p-6" aria-labelledby="best-mandi">
      <Trophy aria-hidden className="pointer-events-none absolute -right-4 -bottom-6 size-44 rotate-12 text-white/15" />
      <p className="inline-flex items-center gap-2 rounded-full bg-white/20 px-3 py-1 text-sm font-semibold"><Trophy className="size-4" aria-hidden />{t("bm.best")}</p>
      <div className="relative mt-3 grid gap-4 md:grid-cols-[1.3fr_1fr] md:items-end">
        <div>
          <h2 id="best-mandi" className="text-3xl font-bold sm:text-4xl">{best.market}</h2>
          <p className="text-lg text-white/90">{best.district}, {best.state}</p>
          <div className="mt-3 flex flex-wrap gap-2 text-[15px] font-medium">
            <Chip><Navigation className="size-4" aria-hidden />{t("bm.km", { n: num(n.km, lang) })}</Chip>
            <Chip><IndianRupee className="size-4" aria-hidden />{t("bm.price_q", { price: money(best.modal_price, lang) })}</Chip>
            <Chip><Truck className="size-4" aria-hidden />{t("bm.trips", { n: n.trips })}</Chip>
            <Chip>{best.days_old === 0 ? t("bm.today") : t("bm.days_old", { n: best.days_old })}: {fmtDate(best.arrival_date, lang, { day: "numeric", month: "short" })}</Chip>
          </div>
        </div>
        <div className="rounded-field bg-white/95 p-4 text-ink shadow-md">
          <p className="text-[15px] font-medium text-muted">{t("bm.take_home")}</p>
          <p className="tabular text-4xl font-bold text-emerald-700">{money(n.takeHome, lang)}</p>
          <p className="tabular text-[15px] text-muted">{t("bm.per_q", { price: money(n.perQ, lang) })} · {num(costs.qty, lang, 1)} q</p>
          <Split n={n} className="mt-3" />
          <p className={cn("mt-3 rounded-field px-3 py-2 text-[15px] font-semibold", gain > 0 ? "bg-emerald-50 text-emerald-800" : "bg-sky-50 text-sky-900")}>
            {gain > 0 && nearest ? <span className="inline-flex items-start gap-1.5"><TrendingUp className="mt-0.5 size-4 shrink-0" aria-hidden />{t("bm.more_than", { amount: money(gain, lang), name: nearest.market })}</span> : t("bm.nearest_best")}
          </p>
          <a href={maps} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-field bg-forest px-4 font-semibold text-ivory hover:bg-forest-deep"><Navigation className="size-4" aria-hidden />{t("bm.directions")}</a>
        </div>
      </div>
    </section>
  );
}

const Chip = ({ children }: { children: ReactNode }) => <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1">{children}</span>;

/** The sale value split into what the farmer keeps, transport, commission and loading. */
function Split({ n, className }: { n: Net; className?: string }) {
  const { t, lang } = useI18n();
  const parts = [["take", Math.max(n.takeHome, 0)], ["transport", n.transport], ["commission", n.commission], ["loading", n.loading]] as const;
  const total = parts.reduce((s, [, v]) => s + v, 0) || 1;
  return (
    <div className={className}>
      <div className="flex h-3 overflow-hidden rounded-full bg-line/40" role="img" aria-label={parts.map(([k, v]) => `${t(`bm.part.${k}`)} ${money(v, lang)}`).join(", ")}>
        {parts.map(([k, v]) => v > 0 && <div key={k} className={PART[k]} style={{ width: `${(v / total) * 100}%` }} />)}
      </div>
      <ul className="tabular mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted">
        {parts.map(([k, v]) => <li key={k} className="inline-flex items-center gap-1"><span aria-hidden className={cn("size-2.5 rounded-full", PART[k])} />{t(`bm.part.${k}`)} {money(v, lang)}</li>)}
      </ul>
    </div>
  );
}

function Stats({ d, t }: { d: Extract<BestMandi, { available: true }>; t: T }) {
  const { lang } = useI18n();
  const tiles = [
    { icon: Store, label: t("bm.stat.markets"), value: num(d.markets.length, lang), sub: t("bm.stat.states", { n: d.states.length - d.states_failed }), c: "from-sky-50 to-sky-100 text-sky-900", i: "bg-sky-500" },
    { icon: TrendingUp, label: t("bm.stat.high"), value: money(d.high_modal, lang), sub: t("bm.per_quintal"), c: "from-emerald-50 to-emerald-100 text-emerald-900", i: "bg-emerald-500" },
    { icon: Scale, label: t("bm.stat.median"), value: money(d.median_modal, lang), sub: t("bm.per_quintal"), c: "from-violet-50 to-violet-100 text-violet-900", i: "bg-violet-500" },
    { icon: TrendingDown, label: t("bm.stat.low"), value: money(d.low_modal, lang), sub: t("bm.per_quintal"), c: "from-rose-50 to-rose-100 text-rose-900", i: "bg-rose-500" },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((x) => (
        <li key={x.label} className={cn("flex items-center gap-3 rounded-field bg-linear-to-br p-4", x.c)}>
          <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-full text-white", x.i)}><x.icon className="size-5" /></span>
          <div className="min-w-0"><p className="text-sm font-medium opacity-80">{x.label}</p><p className="tabular text-xl font-bold sm:text-2xl">{x.value}</p><p className="text-sm opacity-75">{x.sub}</p></div>
        </li>))}
    </ul>
  );
}

function Ranking({ ranked, costs, homeDistrict, homeState, setKm }: { ranked: Ranked[]; costs: Costs; homeDistrict: string | null; homeState: string; setKm: (k: string, v: number) => void }) {
  const { t, lang } = useI18n();
  const [all, setAll] = useState(false);
  const best = ranked[0]?.net?.takeHome ?? 0;
  const worst = ranked.at(-1)?.net?.takeHome ?? 0;
  const shown = all ? ranked : ranked.slice(0, SHOW);
  return (
    <Panel>
      <PanelTitle sub={t("bm.ranked_sub", { km: costs.maxKm, qty: num(costs.qty, lang, 1) })}>{t("bm.ranked")}</PanelTitle>
      {!ranked.length ? <Notice tone="warn">{t("bm.none_in_reach", { km: costs.maxKm })}</Notice> : (
        <ol className="grid gap-3">
          {shown.map((m, i) => <Row key={m.key} m={m} rank={i} best={best} worst={worst} homeDistrict={homeDistrict} homeState={homeState} setKm={setKm} />)}
        </ol>)}
      {ranked.length > SHOW && <button type="button" onClick={() => setAll(!all)} className="mt-3 min-h-11 w-full rounded-field border border-line font-semibold text-forest hover:bg-emerald-50">{all ? t("bm.show_less") : t("bm.show_more", { n: ranked.length - SHOW })}</button>}
    </Panel>
  );
}

function Row({ m, rank, best, worst, homeDistrict, homeState, setKm }: { m: Ranked; rank: number; best: number; worst: number; homeDistrict: string | null; homeState: string; setKm: (k: string, v: number) => void }) {
  const { t, lang } = useI18n();
  const [edit, setEdit] = useState(false);
  const n = m.net!;
  const behind = best - n.takeHome;
  // Bar length: how close this mandi comes to the best one (the worst in the list still shows a sliver).
  const span = best - Math.min(worst, 0) || 1;
  const fill = Math.max(4, ((n.takeHome - Math.min(worst, 0)) / span) * 100);
  const tone = rank === 0 ? "from-emerald-400 to-emerald-600" : behind / Math.max(best, 1) < 0.1 ? "from-lime-400 to-emerald-500" : behind / Math.max(best, 1) < 0.25 ? "from-amber-300 to-orange-500" : "from-rose-300 to-rose-500";
  return (
    <li className={cn("rounded-field border p-3 sm:p-4", rank === 0 ? "border-emerald-300 bg-emerald-50/60" : "border-line bg-paper")}>
      <div className="flex items-start gap-3">
        <span aria-hidden className={cn("tabular grid size-9 shrink-0 place-items-center rounded-full text-base font-bold ring-2", MEDAL[rank] ?? "bg-slate-100 text-slate-700 ring-slate-50")}>{rank + 1}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="min-w-0">
              <p className="text-lg font-semibold leading-snug">{m.market}{rank === 0 && <span className="ml-2 rounded-full bg-emerald-600 px-2 py-0.5 align-middle text-xs font-bold text-white">{t("bm.best_badge")}</span>}</p>
              <p className="text-[15px] text-muted">{m.district}, {m.state}</p>
            </div>
            <div className="text-right">
              <p className="tabular text-xl font-bold text-emerald-700">{money(n.takeHome, lang)}</p>
              <p className="tabular text-sm text-muted">{money(n.perQ, lang)} / q</p>
            </div>
          </div>
          <div aria-hidden className="mt-2 h-2.5 overflow-hidden rounded-full bg-line/40"><div className={cn("h-full rounded-full bg-linear-to-r", tone)} style={{ width: `${fill}%` }} /></div>
          <div className="mt-2 flex flex-wrap gap-1.5 text-sm">
            <Tag c="bg-amber-100 text-amber-900"><IndianRupee className="size-3.5" aria-hidden />{t("bm.price_q", { price: money(m.modal_price, lang) })}</Tag>
            <button type="button" onClick={() => setEdit(!edit)} title={t("bm.edit_km")} className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-1 font-medium text-sky-900 hover:bg-sky-200"><Navigation className="size-3.5" aria-hidden />{t("bm.km", { n: num(n.km, lang) })}<Pencil className="size-3" aria-hidden /></button>
            {m.state.toLowerCase() !== homeState.toLowerCase() && <Tag c="bg-violet-100 text-violet-900"><Globe className="size-3.5" aria-hidden />{t("bm.other_state")}</Tag>}
            {homeDistrict && m.district.toLowerCase() === homeDistrict.toLowerCase() && <Tag c="bg-emerald-100 text-emerald-900"><MapPin className="size-3.5" aria-hidden />{t("bm.your_district")}</Tag>}
            {FARMERS_MARKET.test(m.market) && <Tag c="bg-lime-100 text-lime-900"><Users className="size-3.5" aria-hidden />{t("bm.farmers_market")}</Tag>}
            {m.days_old > 0 && <Tag c="bg-orange-100 text-orange-900">{t("bm.days_old", { n: m.days_old })}</Tag>}
            {behind > 0 && <Tag c="bg-rose-50 text-rose-800">{t("bm.less", { amount: money(behind, lang) })}</Tag>}
          </div>
          {edit && <KmInput value={n.km} onSave={(v) => { setKm(m.key, v); setEdit(false); }} />}
          {m.located === "district" && <p className="mt-1 text-sm text-muted">{t("bm.dist_district")}</p>}
          <details className="mt-2 text-[15px]">
            <summary className="cursor-pointer font-medium text-forest">{t("bm.split")}</summary>
            <Split n={n} className="mt-2" />
            <p className="tabular mt-1 text-sm text-muted">
              {m.min_price != null && m.max_price != null && <>{t("bm.range", { low: money(m.min_price, lang), high: money(m.max_price, lang) })} · </>}
              {m.max_price != null && <>{t("bm.top_quality", { price: money(m.max_price, lang) })} · </>}
              {t("bm.trips", { n: n.trips })}{m.varieties.length > 0 && <> · {m.varieties.join(", ")}</>}
            </p>
          </details>
        </div>
      </div>
    </li>
  );
}

const Tag = ({ c, children }: { c: string; children: ReactNode }) => <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium", c)}>{children}</span>;

function KmInput({ value, onSave }: { value: number | null; onSave: (v: number) => void }) {
  const { t } = useI18n();
  const [v, setV] = useState(value ? String(value) : "");
  return (
    <form className="mt-2 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (Number(v) >= 0 && v !== "") onSave(Math.round(Number(v))); }}>
      <Field label={t("bm.km_label")} className="w-40">{(p) => <Input {...p} type="number" inputMode="numeric" min={0} max={2000} value={v} onChange={(e) => setV(e.target.value)} />}</Field>
      <button type="submit" className="min-h-11 rounded-field bg-forest px-4 font-semibold text-ivory hover:bg-forest-deep">{t("c.save")}</button>
    </form>
  );
}

function Unknown({ rows, open, setKm }: { rows: Ranked[]; open: boolean; setKm: (k: string, v: number) => void }) {
  const { t, lang } = useI18n();
  return (
    <Panel>
      <details open={open}>
        <summary className="cursor-pointer text-lg font-semibold">{open ? t("bm.by_price") : t("bm.unknown", { n: rows.length })}</summary>
        <p className="mt-1 text-[15px] text-muted">{open ? t("bm.by_price_sub") : t("bm.unknown_sub")}</p>
        <ul className="mt-3 grid gap-2">
          {rows.slice(0, 40).map((m) => (
            <li key={mandiKey(m)} className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 pb-2">
              <div><p className="font-medium">{m.market}</p><p className="text-sm text-muted">{m.district}, {m.state}</p><p className="tabular mt-0.5"><Tag c="bg-amber-100 text-amber-900"><IndianRupee className="size-3.5" aria-hidden />{t("bm.price_q", { price: money(m.modal_price, lang) })}</Tag></p></div>
              <KmInput value={null} onSave={(v) => setKm(m.key, v)} />
            </li>))}
        </ul>
      </details>
    </Panel>
  );
}

function CostPanel({ costs, set }: { costs: Costs; set: (c: Costs) => void }) {
  const { t } = useI18n();
  const field = (k: keyof Costs) => ({ value: costs[k] === 0 ? "0" : String(costs[k] || ""), onChange: (e: ChangeEvent<HTMLInputElement>) => set({ ...costs, [k]: Number(e.target.value) }) });
  return (
    <Panel className="border-orange-200 bg-linear-to-b from-orange-50 to-paper lg:sticky lg:top-4">
      <PanelTitle sub={t("bm.costs_sub")}><span className="inline-flex items-center gap-2"><Truck className="size-5 text-orange-600" aria-hidden />{t("bm.costs")}</span></PanelTitle>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("bm.rent")}>{(p) => <Input {...p} type="number" inputMode="decimal" min={0} step="any" {...field("rentPerKm")} />}</Field>
          <Field label={t("bm.load")}>{(p) => <Input {...p} type="number" inputMode="decimal" min={1} step="any" {...field("loadQ")} />}</Field>
        </div>
        <Check label={t("bm.return")} checked={costs.returnTrip} onChange={(e) => set({ ...costs, returnTrip: e.target.checked })} />
        <Field label={t("bm.commission")} hint={t("bm.commission_hint")}>{(p) => <Input {...p} type="number" inputMode="decimal" min={0} max={30} step="any" {...field("commissionPct")} />}</Field>
        <Field label={t("bm.loading_cost")}>{(p) => <Input {...p} type="number" inputMode="decimal" min={0} step="any" {...field("loadingPerQ")} />}</Field>
        <label className="grid gap-1.5">
          <span className="font-medium">{t("bm.max_km", { n: costs.maxKm })}</span>
          <input type="range" min={25} max={500} step={25} value={costs.maxKm} onChange={(e) => set({ ...costs, maxKm: Number(e.target.value) })} className="accent-orange-500" />
        </label>
        <button type="button" onClick={() => set({ ...DEFAULT_COSTS, qty: costs.qty })} className="min-h-11 rounded-field border border-orange-300 font-semibold text-orange-800 hover:bg-orange-100">{t("bm.reset")}</button>
      </div>
    </Panel>
  );
}

function How({ d }: { d: Extract<BestMandi, { available: true }> }) {
  const { t } = useI18n();
  const dots = ["bg-amber-500", PART.transport, PART.commission, PART.loading, PART.take];
  return (
    <Panel>
      <PanelTitle><span className="inline-flex items-center gap-2"><Layers className="size-5 text-violet-600" aria-hidden />{t("bm.how")}</span></PanelTitle>
      <ol className="grid gap-2">{([1, 2, 3, 4, 5] as const).map((i) => <li key={i} className="flex items-start gap-2.5"><span aria-hidden className={cn("mt-1.5 size-3 shrink-0 rounded-full", dots[i - 1])} />{t(`bm.how.${i}`)}</li>)}</ol>
      <p className="mt-3 rounded-field bg-sky-50 p-3 text-[15px] text-sky-950">{t("bm.how.dist", { f: d.road_factor })}</p>
      <p className="mt-2 rounded-field bg-amber-50 p-3 text-[15px] text-amber-950">{t("bm.how.price")}</p>
      <p className="mt-3 text-sm text-muted">{t("bm.source", { source: d.source, places: d.places })}</p>
    </Panel>
  );
}

function Tips() {
  const { t } = useI18n();
  const tips = [
    { i: Layers, c: "bg-emerald-100 text-emerald-800" }, { i: Sunrise, c: "bg-amber-100 text-amber-800" }, { i: Scale, c: "bg-sky-100 text-sky-800" },
    { i: TrendingUp, c: "bg-rose-100 text-rose-800" }, { i: Users, c: "bg-violet-100 text-violet-800" }, { i: Globe, c: "bg-teal-100 text-teal-800" },
  ];
  return (
    <Panel>
      <PanelTitle><span className="inline-flex items-center gap-2"><Trophy className="size-5 text-amber-500" aria-hidden />{t("bm.tips")}</span></PanelTitle>
      <ul className="grid gap-3 sm:grid-cols-2">
        {tips.map(({ i: I, c }, n) => (
          <li key={n} className="flex items-start gap-3">
            <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full", c)}><I className="size-5" /></span>
            <div><p className="font-semibold">{t(`bm.tip.${n + 1}t` as "bm.tip.1t")}</p><p className="text-[15px] text-muted">{t(`bm.tip.${n + 1}` as "bm.tip.1")}</p></div>
          </li>))}
      </ul>
    </Panel>
  );
}
