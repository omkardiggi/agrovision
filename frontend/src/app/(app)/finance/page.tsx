"use client";
import { Coins, IndianRupee, Percent, Plus, Search, Store, Trash2, TrendingDown, TrendingUp, Wheat } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { FarmPicker, NeedsFarm } from "@/components/app-shell";
import { AmountBars, DataTable, YearChart } from "@/components/charts";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { ErrorNote, Loading, Modal, PageHead, Panel, PanelTitle } from "@/components/ui/misc";
import { api, ApiError, useApi, type Loaded } from "@/lib/api";
import { useFarm } from "@/lib/farm";
import { acres, fmtDate, ha, isoDay, money, num } from "@/lib/format";
import { cropName, tr, useI18n } from "@/lib/i18n";
import type { Farm, Finance, PlanInput, PlanResult, Price } from "@/lib/types";
import { cn } from "@/lib/utils";

const COSTS = ["seed", "fertilizer", "labour", "irrigation", "treatment", "other"] as const;
const COST_COLOR: Record<(typeof COSTS)[number], string> = { seed: "bg-lime-500", fertilizer: "bg-emerald-600", labour: "bg-sky-500", irrigation: "bg-cyan-400", treatment: "bg-violet-500", other: "bg-slate-400" };
type Form = Record<keyof PlanInput, string>;
const toInput = (f: Form) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v) || 0])) as unknown as PlanInput;

export default function Page() {
  const { t } = useI18n();
  const { farms, farm } = useFarm();
  if (farms.error && !farms.data) return <><PageHead title={t("f.title")} /><ErrorNote error={farms.error} retry={farms.reload} /></>;
  if (!farms.data) return <Loading />;
  return <><PageHead title={t("f.title")}><FarmPicker /></PageHead>{farm ? <View key={farm.id} farm={farm} /> : <NeedsFarm />}</>;
}

function View({ farm }: { farm: Farm }) {
  const fin = useApi<Finance>(`/farms/${farm.id}/finance`);
  const [price, setPrice] = useState<string | null>(null);
  if (fin.error && !fin.data) return <ErrorNote error={fin.error} retry={fin.reload} />;
  if (!fin.data) return <Loading />;
  return <div className="grid gap-4 [&>*]:min-w-0"><Summary farm={farm} d={fin.data} /><Calculator farm={farm} last={fin.data.latest_plan?.inputs} price={price} saved={fin.reload} /><Market farm={farm} use={setPrice} /><Records farm={farm} fin={fin} /></div>;
}

function Calculator({ farm, last, price, saved }: { farm: Farm; last?: PlanInput; price: string | null; saved: () => void }) {
  const { t, lang } = useI18n();
  const [f, setF] = useState<Form>(() => Object.fromEntries((["area_ha", "yield_kg_per_ha", "price_per_kg", ...COSTS, "assumed_loss_percent", "assumed_effectiveness_percent"] as (keyof PlanInput)[]).map((k) => [k, last ? String(last[k] || "") : k === "area_ha" ? ha(farm.area_m2).toFixed(2) : ""])) as Form);
  const [r, setR] = useState<PlanResult | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [state, setState] = useState<"" | "busy" | "saved">("");
  useEffect(() => { if (price) setF((p) => ({ ...p, price_per_kg: price })); }, [price]);
  const complete = Number(f.area_ha) > 0 && Number(f.yield_kg_per_ha) > 0 && Number(f.price_per_kg) > 0;
  useEffect(() => {
    if (!complete) { setR(null); return; }
    const c = new AbortController();
    const i = setTimeout(() => api<PlanResult>("/finance/calculate", { method: "POST", json: toInput(f), signal: c.signal }).then((x) => { setR(x); setError(null); }, (e) => { if (!c.signal.aborted) setError(e as ApiError); }), 350);
    return () => { clearTimeout(i); c.abort(); };
  }, [f, complete]);
  const save = async () => {
    setState("busy");
    try { await api(`/farms/${farm.id}/finance/plans`, { method: "POST", json: { crop_cycle_id: farm.active_cycle?.id ?? null, inputs: toInput(f) } }); setState("saved"); saved(); } catch (e) { setError(e as ApiError); setState(""); }
  };
  const input = (k: keyof PlanInput, label: string, max?: number) => <Field key={k} label={label}>{(p) => <Input {...p} type="number" inputMode="decimal" min={0} max={max} step="any" value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setState(""); }} />}</Field>;
  const sc = r?.scenarios;
  return (
    <Panel>
      <PanelTitle sub={t("f.plan_text")}>{t("f.plan")}</PanelTitle>
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[1.1fr_1fr]">
        <div className="grid content-start gap-5">
          <div className="grid gap-3 sm:grid-cols-3 sm:items-end">{input("area_ha", t("f.area"))}{input("yield_kg_per_ha", t("f.yield"))}{input("price_per_kg", t("f.price"))}</div>
          <fieldset><legend className="mb-2 font-semibold">{t("f.costs")}</legend><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{COSTS.map((k) => input(k, t(`f.c.${k}`)))}</div></fieldset>
          <fieldset><legend className="mb-2 font-semibold">{t("f.assume")}</legend><div className="grid items-end gap-3 sm:grid-cols-2">{input("assumed_loss_percent", t("f.loss"), 100)}{input("assumed_effectiveness_percent", t("f.eff"), 100)}</div><p className="mt-2 text-[15px] text-muted">{t("f.assume_note")}</p></fieldset>
        </div>
        <div aria-live="polite" className="rounded-field bg-ivory p-4 sm:p-5">
          {error && <ErrorNote error={error} className="mb-3" />}
          {!r || !sc ? <p className="text-muted">{t("f.plan_text")}</p> : <>
            <p className="text-muted">{t("f.profit")}, {t("f.no_disease").toLowerCase()}</p>
            <p className={cn("tabular text-4xl font-semibold", sc.no_disease.profit < 0 && "text-danger")}>{money(sc.no_disease.profit, lang)}</p>
            <dl className="tabular mt-3 grid grid-cols-2 gap-x-6 gap-y-2">{([[t("f.revenue"), money(sc.no_disease.revenue, lang)], [t("f.cost"), money(sc.no_disease.production_cost, lang)], [t("f.be_price"), sc.no_disease.break_even_price == null ? "–" : `${money(sc.no_disease.break_even_price, lang, 2)}/kg`], [t("f.be_yield"), r.break_even_yield_kg == null ? "–" : `${num(r.break_even_yield_kg, lang)} kg`]]).map(([a, b]) => <div key={a}><dt className="text-[15px] text-muted">{a}</dt><dd className="font-medium">{b}</dd></div>)}</dl>
            <Extra sc={sc.no_disease} areaHa={Number(f.area_ha)} costs={COSTS.map((k) => [k, Number(f[k]) || 0] as const)} />
            {Number(f.assumed_loss_percent) > 0 && <div className="mt-5 border-t border-line pt-4">
              <AmountBars items={[{ label: t("f.no_disease"), value: sc.no_disease.profit }, { label: t("f.treated"), value: sc.disease_treated.profit }, { label: t("f.untreated"), value: sc.disease_untreated.profit }]} />
              <p className="tabular mt-4">{t("f.benefit")}: <b className={r.treatment.net_benefit < 0 ? "text-danger" : "text-emerald"}>{money(r.treatment.net_benefit, lang)}</b> ({t("f.avoided").toLowerCase()}: {num(r.treatment.loss_avoided_kg, lang)} kg)</p>
              {r.treatment.break_even_effectiveness_percent != null && <p className="tabular text-[15px] text-muted">{t("f.be_eff", { n: num(r.treatment.break_even_effectiveness_percent, lang, 1) })}</p>}
            </div>}
            <Button className="mt-5" busy={state === "busy"} disabled={state === "saved"} onClick={save}>{t(state === "saved" ? "c.saved" : "f.save")}</Button>
          </>}
        </div>
      </div>
    </Panel>
  );
}

function Market({ farm, use }: { farm: Farm; use: (p: string) => void }) {
  const { t, lang } = useI18n();
  const [q, setQ] = useState({ commodity: farm.active_cycle?.crop.replace(/_/g, " ") ?? "", state: farm.state ?? "", district: "" });
  const [d, setD] = useState<{ records: Price[] } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { setD(await api(`/market-prices?${new URLSearchParams(Object.entries(q).filter(([, v]) => v.trim()))}`)); } catch (x) { setError(x as ApiError); setD(null); }
    setBusy(false);
  };
  const field = (k: keyof typeof q, label: string) => <Field label={label} className="min-w-40 flex-1">{(p) => <Input {...p} required={k === "commodity"} minLength={2} maxLength={60} value={q[k]} onChange={(e) => setQ({ ...q, [k]: e.target.value })} />}</Field>;
  return (
    <Panel>
      <PanelTitle sub={t("f.prices_text")} action={<Link href="/sell" className="inline-flex min-h-10 items-center gap-2 rounded-field bg-linear-to-r from-amber-500 to-orange-600 px-3 text-[15px] font-semibold text-white hover:from-amber-600 hover:to-orange-700"><Store className="size-4" aria-hidden />{t("bm.go_sell")}</Link>}>{t("f.prices")}</PanelTitle>
      <form onSubmit={go} className="flex flex-wrap items-end gap-3">{field("commodity", t("f.commodity"))}{field("state", t("f.state"))}{field("district", t("f.district"))}<Button type="submit" variant="outline" busy={busy}>{!busy && <Search aria-hidden />}{t("f.search")}</Button></form>
      {error && <ErrorNote error={error} className="mt-4" />}
      {d && (d.records.length ? <div className="mt-4"><DataTable head={[t("f.market"), t("c.date"), t("f.modal"), t("f.minmax"), ""]} rows={d.records.map((r) => [<span key="m">{r.market}<span className="block text-sm text-muted">{r.district}, {r.state}{r.variety && `, ${r.variety}`}</span></span>, fmtDate(r.arrival_date, lang), <b key="p">{money(r.modal_price, lang)}</b>, r.min_price != null && r.max_price != null ? `${money(r.min_price, lang)} – ${money(r.max_price, lang)}` : "–", <Button key="u" size="sm" variant="ghost" onClick={() => use((r.modal_price / 100).toFixed(2))}>{t("f.use")}</Button>])} /></div> : <p className="mt-4 text-muted">{t("f.no_prices")}</p>)}
    </Panel>
  );
}

function Records({ farm, fin }: { farm: Farm; fin: Loaded<Finance> }) {
  const { t, lang } = useI18n();
  const [form, setForm] = useState<"expenses" | "yields" | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const d = fin.data!;
  const del = async (kind: string, id: string) => {
    if (!confirm(t("c.confirm_delete"))) return;
    try { await api(`/farms/${farm.id}/${kind}/${id}`, { method: "DELETE" }); await fin.reload(); } catch (e) { setError(e as ApiError); }
  };
  const list = [
    ...d.expenses.map((e) => ({ id: e.id, kind: "expenses", day: e.spent_on, text: t(`f.c.${e.category as (typeof COSTS)[number]}`), note: e.notes, amount: -Number(e.amount) })),
    ...d.treatments.map((e) => ({ id: e.id, kind: "treatments", day: e.applied_on, text: t("f.c.treatment"), note: e.description, amount: -Number(e.cost) })),
    ...d.yields.map((e) => ({ id: e.id, kind: "yields", day: e.harvested_on, text: `${t("f.harvest")}: ${cropName(t, e.crop)}`, note: `${num(Number(e.quantity_kg), lang)} kg${e.price_per_kg != null ? `, ${money(Number(e.price_per_kg), lang, 2)}/kg` : ""}`, amount: Number(e.quantity_kg) * Number(e.price_per_kg ?? 0) })),
  ].sort((a, b) => b.day.localeCompare(a.day));
  return (
    <Panel>
      <PanelTitle action={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setForm("expenses")}><Plus aria-hidden />{t("f.add_expense")}</Button><Button size="sm" variant="outline" onClick={() => setForm("yields")}><Plus aria-hidden />{t("f.add_harvest")}</Button></div>}>{t("f.records")}</PanelTitle>
      {error && <ErrorNote error={error} className="mb-3" />}
      {!list.length ? <p className="text-muted">{t("f.no_records")}</p> : (
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2 [&>*]:min-w-0">
          <div><h3 className="mb-2 font-semibold">{t("f.by_year")}</h3><YearChart data={d.by_year} /></div>
          {Object.keys(d.by_category).length > 0 && <div><h3 className="mb-3 font-semibold">{t("f.by_cat")}</h3><AmountBars color="var(--color-data-2)" items={Object.entries(d.by_category).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: tr(t, "f.c.", k), value: v }))} /></div>}
          <div className="lg:col-span-2"><DataTable head={[t("c.date"), t("f.category"), t("c.notes"), t("f.amount"), ""]} rows={list.map((x) => [fmtDate(x.day, lang), x.text, x.note ?? "", <span key="a" className={x.amount < 0 ? "" : "font-medium text-emerald"}>{money(x.amount, lang)}</span>, x.kind === "treatments" ? "" : <Button key="d" size="sm" variant="ghost" aria-label={t("c.delete")} onClick={() => del(x.kind, x.id)}><Trash2 aria-hidden /></Button>])} /></div>
        </div>
      )}
      <p className="mt-5 max-w-prose text-[15px] text-muted">{t("f.no_prediction")}</p>
      <Modal open={form !== null} onOpenChange={(o) => !o && setForm(null)} title={t(form === "yields" ? "f.add_harvest" : "f.add_expense")}>{form && <RecordForm kind={form} farm={farm} done={() => { setForm(null); void fin.reload(); }} />}</Modal>
    </Panel>
  );
}

function RecordForm({ kind, farm, done }: { kind: "expenses" | "yields"; farm: Farm; done: () => void }) {
  const { t } = useI18n();
  const [v, setV] = useState({ day: isoDay(), amount: "", category: "seed", notes: "", crop: farm.active_cycle?.crop ?? "", quantity: "", price: "" });
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const cycle = farm.active_cycle?.id ?? null;
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    const json = kind === "expenses" ? { crop_cycle_id: cycle, category: v.category, amount: +v.amount, spent_on: v.day, notes: v.notes || null }
      : { crop_cycle_id: v.crop === farm.active_cycle?.crop ? cycle : null, crop: v.crop, harvested_on: v.day, quantity_kg: +v.quantity, price_per_kg: v.price === "" ? null : +v.price };
    try { await api(`/farms/${farm.id}/${kind}`, { method: "POST", json }); done(); } catch (x) { setError(x as ApiError); setBusy(false); }
  };
  const n = { type: "number", inputMode: "decimal", step: "any", min: 0 } as const;
  return (
    <form onSubmit={save} className="grid gap-4">
      {error && <ErrorNote error={error} />}
      <Field label={t("c.date")}>{(p) => <Input {...p} type="date" required max={isoDay()} value={v.day} onChange={on("day")} />}</Field>
      {kind === "expenses" ? <>
        <Field label={t("f.category")}>{(p) => <Select {...p} value={v.category} onChange={on("category")}>{COSTS.map((c) => <option key={c} value={c}>{t(`f.c.${c}`)}</option>)}</Select>}</Field>
        <Field label={t("f.amount")}>{(p) => <Input {...p} {...n} required min={0.01} value={v.amount} onChange={on("amount")} />}</Field>
        <Field label={t("c.notes")} optional={t("c.optional")}>{(p) => <Input {...p} maxLength={500} value={v.notes} onChange={on("notes")} />}</Field>
      </> : <>
        <Field label={t("c.crop")}>{(p) => <Input {...p} required maxLength={60} value={v.crop} onChange={on("crop")} />}</Field>
        <Field label={t("f.quantity")}>{(p) => <Input {...p} {...n} required min={0.01} value={v.quantity} onChange={on("quantity")} />}</Field>
        <Field label={t("f.price")} optional={t("c.optional")}>{(p) => <Input {...p} {...n} value={v.price} onChange={on("price")} />}</Field>
      </>}
      <Button type="submit" busy={busy}>{t("c.save")}</Button>
    </form>
  );
}

/** This year's money from the records, with the season's harvest and the cost per acre. */
function Summary({ farm, d }: { farm: Farm; d: Finance }) {
  const { t, lang } = useI18n();
  const year = new Date().getFullYear();
  const y = d.by_year.find((x) => x.year === year) ?? { revenue: 0, expenses: 0, profit: 0 };
  const kg = d.yields.filter((x) => new Date(x.harvested_on).getFullYear() === year).reduce((s, x) => s + Number(x.quantity_kg), 0);
  const ac = acres(farm.area_m2);
  const all = d.by_year.reduce((s, x) => s + x.profit, 0);
  const margin = y.revenue > 0 ? (y.profit / y.revenue) * 100 : null;
  const tiles = [
    { i: TrendingUp, c: "from-emerald-50 to-emerald-100 text-emerald-950", ic: "bg-emerald-500", label: t("px.income"), value: money(y.revenue, lang), sub: String(year) },
    { i: TrendingDown, c: "from-orange-50 to-orange-100 text-orange-950", ic: "bg-orange-500", label: t("px.spent"), value: money(y.expenses, lang), sub: ac > 0 ? t("px.per_acre", { v: money(y.expenses / ac, lang) }) : String(year) },
    { i: IndianRupee, c: y.profit < 0 ? "from-red-50 to-red-100 text-red-950" : "from-amber-50 to-amber-100 text-amber-950", ic: y.profit < 0 ? "bg-red-500" : "bg-amber-500", label: t("px.profit"), value: money(y.profit, lang), sub: margin == null ? t("px.no_income") : t("px.margin", { n: num(margin, lang) }) },
    { i: Wheat, c: "from-lime-50 to-lime-100 text-lime-950", ic: "bg-lime-600", label: t("px.harvested"), value: t("p.quintals", { n: num(kg / 100, lang, 1) }), sub: ac > 0 && kg > 0 ? t("px.q_per_acre", { n: num(kg / 100 / ac, lang, 1) }) : t("px.no_harvest") },
  ];
  return (
    <section className="rounded-field bg-linear-to-br from-forest via-emerald-800 to-teal-800 p-4 text-white shadow-md sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><p className="text-xl font-bold">{t("px.title", { year })}</p><p className="text-white/80">{farm.name} · {num(ac, lang, 2)} {t("c.acres")}</p></div>
        {d.by_year.length > 1 && <p className="tabular rounded-full bg-white/15 px-3 py-1 text-[15px] font-medium">{t("px.all_years", { v: money(all, lang) })}</p>}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((x) => (
          <li key={x.label} className={cn("flex min-w-0 items-center gap-3 rounded-field bg-linear-to-br p-3 sm:p-4", x.c)}>
            <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-full text-white", x.ic)}><x.i className="size-5" /></span>
            <div className="min-w-0"><p className="text-sm font-medium opacity-80">{x.label}</p><p className="tabular truncate text-xl font-bold">{x.value}</p><p className="truncate text-sm opacity-75">{x.sub}</p></div>
          </li>))}
      </ul>
      {!d.expenses.length && !d.yields.length && <p className="mt-3 text-[15px] text-white/85">{t("px.empty")}</p>}
    </section>
  );
}

/** More from the same plan: profit per acre, return on each rupee, margin and where the money goes. */
function Extra({ sc, areaHa, costs }: { sc: PlanResult["expected"]; areaHa: number; costs: (readonly [(typeof COSTS)[number], number])[] }) {
  const { t, lang } = useI18n();
  const ac = areaHa * 2.4710538;
  const per = ac > 0 ? sc.profit / ac : null;
  const ret = sc.production_cost > 0 ? sc.revenue / sc.production_cost : null;
  const margin = sc.revenue > 0 ? (sc.profit / sc.revenue) * 100 : null;
  const total = costs.reduce((s, [, v]) => s + v, 0);
  const stats = [
    { i: IndianRupee, label: t("px.profit_acre"), value: per == null ? "–" : money(per, lang), c: per != null && per < 0 ? "text-danger" : "text-emerald-700" },
    { i: Coins, label: t("px.return"), value: ret == null ? "–" : money(ret, lang, 2), c: ret != null && ret < 1 ? "text-danger" : "text-emerald-700" },
    { i: Percent, label: t("px.margin_label"), value: margin == null ? "–" : `${num(margin, lang)}%`, c: margin != null && margin < 0 ? "text-danger" : "text-emerald-700" },
  ];
  return (
    <div className="mt-4 grid gap-4 border-t border-line pt-4">
      <ul className="grid grid-cols-3 gap-2">{stats.map((x) => <li key={x.label} className="min-w-0 rounded-field bg-paper p-2.5 text-center"><x.i aria-hidden className="mx-auto size-4 text-muted" /><p className={cn("tabular mt-1 text-lg font-bold", x.c)}>{x.value}</p><p className="text-xs text-muted">{x.label}</p></li>)}</ul>
      {ret != null && <p className="text-[15px]">{ret >= 1 ? t("px.return_text", { v: money(ret, lang, 2) }) : t("px.return_loss", { v: money(ret, lang, 2) })}</p>}
      {total > 0 && <div>
        <p className="mb-1.5 font-semibold">{t("px.cost_split")}</p>
        <div className="flex h-3 overflow-hidden rounded-full bg-line/40" aria-hidden>{costs.map(([k, v]) => v > 0 && <div key={k} className={COST_COLOR[k]} style={{ width: `${(v / total) * 100}%` }} />)}</div>
        <ul className="tabular mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">{costs.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => <li key={k} className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5"><span aria-hidden className={cn("size-2.5 rounded-full", COST_COLOR[k])} />{t(`f.c.${k}`)}</span><span className="text-muted">{money(v, lang)} · {num((v / total) * 100, lang)}%</span></li>)}</ul>
      </div>}
    </div>
  );
}
