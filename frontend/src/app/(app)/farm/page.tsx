"use client";
import { Bug, CalendarDays, CheckCircle2, Compass, Pencil, Plus, Ruler, ScanLine, Sprout, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { FarmPicker, labelName } from "@/components/app-shell";
import { FarmMap } from "@/components/farm-map";
import { FarmSatellite } from "@/components/farm-satellite";
import { localize } from "@/components/knowledge";
import { PlaceSearch, useGps } from "@/components/place-search";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ErrorNote, Loading, Modal, Notice, PageHead, Panel, PanelTitle } from "@/components/ui/misc";
import { api, ApiError, useApi } from "@/lib/api";
import { useFarm } from "@/lib/farm";
import { acres, fmtDate, ha, isoDay, money, num } from "@/lib/format";
import { pointFrom, ringArea } from "@/lib/geo";
import { cropName, useI18n } from "@/lib/i18n";
import { guntas, perimeter, plants, season } from "@/lib/season";
import { en } from "@/lib/i18n/en";
import type { Cycle, Farm, Knowledge, ScanRow } from "@/lib/types";
import { cn } from "@/lib/utils";

type LL = [number, number];
type Treatment = { id: string; label: string | null; description: string; applied_on: string; cost: string | number };
const CROPS = Object.keys(en).filter((k) => k.startsWith("crop.")).map((k) => k.slice(5));
const STAGES = ["seedling", "vegetative", "flowering", "fruiting", "maturity"] as const;

export default function Page() {
  const { t } = useI18n();
  const { farms, farm, select } = useFarm();
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (new URLSearchParams(location.search).get("new")) setAdding(true); }, []);
  if (farms.error && !farms.data) return <><PageHead title={t("fm.title")} /><ErrorNote error={farms.error} retry={farms.reload} /></>;
  if (!farms.data) return <Loading />;
  const none = !farms.data.length;
  if (adding || none) return <><PageHead title={t("fm.new")}>{!none && <Button variant="ghost" onClick={() => setAdding(false)}>{t("c.cancel")}</Button>}</PageHead><FarmForm done={async (f) => { await farms.reload(); select(f.id); setAdding(false); history.replaceState(null, "", "/farm"); }} /></>;
  return <><PageHead title={t("fm.title")}><FarmPicker /><Button onClick={() => setAdding(true)}><Plus aria-hidden />{t("fm.new")}</Button></PageHead>{farm && <View key={farm.id} farm={farm} changed={farms.reload} />}</>;
}

/** Draws a closed ring by tapping, by dragging corners, or by walking with GPS. */
function Draw({ ring, setRing, near }: { ring: LL[]; setRing: (r: LL[]) => void; near?: LL }) {
  const { t, lang } = useI18n();
  const [focus, setFocus] = useState<LL | null>(near ?? null);
  const { gps, here } = useGps();
  const m2 = ringArea(ring);
  return (
    <div className="grid gap-3">
      <PlaceSearch go={setFocus} gps={gps} here={here} />
      <p>{t("fm.draw_help")} <span className="text-muted">{t("fm.gps_help")}</span></p>
      <FarmMap className="h-[56dvh] min-h-80" label={t("fm.draw")} ring={ring} onRing={setRing} focus={focus} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" busy={gps.busy} onClick={() => here((p) => { setRing([...ring, p]); setFocus(p); })}>{t("fm.gps_corner")}</Button>
        <Button variant="ghost" size="sm" disabled={!ring.length} onClick={() => setRing(ring.slice(0, -1))}><Undo2 aria-hidden />{t("fm.undo")}</Button>
        <Button variant="ghost" size="sm" disabled={!ring.length} onClick={() => setRing([])}>{t("fm.redraw")}</Button>
        <p className="tabular ml-auto font-medium" aria-live="polite">{ring.length > 2 ? `${t("fm.area")}: ${num(ha(m2), lang, 2)} ${t("c.hectares")} (${num(acres(m2), lang, 2)} ${t("c.acres")})` : t("fm.need3")}</p>
      </div>
      {gps.acc != null && <p className="text-[15px] text-muted">{t("fm.gps_acc", { n: gps.acc })}</p>}
      {gps.bad && <p role="alert" className="text-danger">{t("fm.gps_fail")}</p>}
      <p className="text-sm text-muted">{t("fm.basemap_note")}</p>
    </div>
  );
}
const polygon = (r: LL[]) => ({ type: "Polygon", coordinates: [[...r, r[0]]] });

const FIELDS = ["name", "village", "district", "state", "notes"] as const;
function Details({ v, set }: { v: Record<string, string>; set: (v: Record<string, string>) => void }) {
  const { t } = useI18n();
  return <>{FIELDS.slice(0, 4).map((k) => <Field key={k} label={t(`fm.${k as "name"}`)} optional={k === "name" ? undefined : t("c.optional")}>{(p) => <Input {...p} required={k === "name"} maxLength={120} value={v[k] ?? ""} onChange={(e) => set({ ...v, [k]: e.target.value })} />}</Field>)}
    <Field label={t("c.notes")} optional={t("c.optional")}>{(p) => <Textarea {...p} maxLength={2000} value={v.notes ?? ""} onChange={(e) => set({ ...v, notes: e.target.value })} />}</Field></>;
}
const clean = (v: Record<string, string>) => Object.fromEntries(FIELDS.map((k) => [k, v[k]?.trim() || null]));

function FarmForm({ done }: { done: (f: Farm) => Promise<void> }) {
  const { t } = useI18n();
  const [v, setV] = useState<Record<string, string>>({});
  const [ring, setRing] = useState<LL[]>([]);
  const [near] = useState(() => pointFrom(location.search) ?? undefined);  // a point chosen on the Map page
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await done(await api<Farm>("/farms", { method: "POST", json: { ...clean(v), boundary: polygon(ring) } })); } catch (x) { setError(x as ApiError); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="grid items-start gap-4 lg:grid-cols-[1fr_1.9fr]">
      <Panel className="grid gap-4"><Details v={v} set={setV} />{error && <ErrorNote error={error} />}<Button type="submit" size="lg" busy={busy} disabled={ring.length < 3 || !v.name?.trim()}>{t("c.save")}</Button>{ring.length < 3 && <p className="text-[15px] text-muted">{t("fm.need3")}</p>}</Panel>
      <Panel className="order-first lg:order-none"><PanelTitle>{t("fm.draw")}</PanelTitle><Draw ring={ring} setRing={setRing} near={near} /></Panel>
    </form>
  );
}

function View({ farm, changed }: { farm: Farm; changed: () => Promise<void> }) {
  const { t, lang } = useI18n();
  const cycles = useApi<Cycle[]>(`/farms/${farm.id}/cycles`);
  const treats = useApi<Treatment[]>(`/farms/${farm.id}/treatments`);
  const [open, setOpen] = useState<"details" | "boundary" | "treatment" | { cycle: Cycle | null } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const run = async (f: () => Promise<unknown>) => { setError(null); try { await f(); } catch (e) { setError(e as ApiError); } };
  const close = () => setOpen(null);
  const removeFarm = () => confirm(`${t("fm.delete_text")}\n\n${t("c.confirm_delete")}`) && run(async () => { await api(`/farms/${farm.id}`, { method: "DELETE" }); await changed(); });
  const drop = (path: string, after: () => Promise<void>) => confirm(t("c.confirm_delete")) && run(async () => { await api(`/farms/${farm.id}/${path}`, { method: "DELETE" }); await after(); });
  const refresh = async () => { await Promise.all([cycles.reload(), changed()]); };
  const harvest = (c: Cycle) => run(async () => { await api(`/farms/${farm.id}/cycles/${c.id}`, { method: "PUT", json: { ...cycleJson(c), status: "harvested" } }); await refresh(); });
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[1.4fr_1fr] [&>*]:min-w-0">
      <div className="grid gap-4">
        {error && <ErrorNote error={error} />}
        {note && <Notice tone="ok">{note}</Notice>}
        <Overview farm={farm} />
        <Panel>
          <PanelTitle action={<Button size="sm" variant="outline" onClick={() => setOpen("boundary")}><Pencil aria-hidden />{t("c.edit")}</Button>} sub={`${num(ha(farm.area_m2), lang, 2)} ${t("c.hectares")} (${num(acres(farm.area_m2), lang, 2)} ${t("c.acres")})`}>{t("fm.boundary")}</PanelTitle>
          <FarmMap label={farm.name} boundary={farm.boundary} />
        </Panel>
        <Panel>
          <PanelTitle action={<Button size="sm" variant="outline" onClick={() => setOpen("details")}><Pencil aria-hidden />{t("c.edit")}</Button>}>{t("fm.details")}</PanelTitle>
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">{FIELDS.map((k) => farm[k] && <div key={k}><dt className="text-[15px] text-muted">{k === "notes" ? t("c.notes") : t(`fm.${k}`)}</dt><dd className="break-words whitespace-pre-line">{farm[k]}</dd></div>)}</dl>
          <Button variant="ghost" size="sm" className="mt-4 text-danger hover:bg-danger-soft" onClick={removeFarm}><Trash2 aria-hidden />{t("fm.delete")}</Button>
        </Panel>
      </div>
      <div className="grid gap-4">
        {farm.active_cycle && <Season farm={farm} c={farm.active_cycle} />}
        <Health farm={farm} />
        <Panel>
          <PanelTitle action={<Button size="sm" onClick={() => setOpen({ cycle: null })}><Plus aria-hidden />{t("fm.add_crop")}</Button>}>{t("fm.crops")}</PanelTitle>
          {cycles.error ? <ErrorNote error={cycles.error} retry={cycles.reload} /> : !cycles.data ? <Loading /> : !cycles.data.length ? <p className="text-muted">{t("fm.no_crops")}</p> : (
            <ul className="divide-y divide-line">{cycles.data.map((c) => <Row key={c.id} title={`${cropName(t, c.crop)}${c.variety ? ` (${c.variety})` : ""}`} edit={() => setOpen({ cycle: c })} remove={() => drop(`cycles/${c.id}`, refresh)}>
              <p className="text-[15px] text-muted"><span className={cn("mr-1.5 rounded-full px-2 py-0.5 text-xs font-semibold", c.status === "active" ? "bg-emerald-100 text-emerald-800" : c.status === "harvested" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700")}>{t(`fm.cs.${c.status}`)}</span>{t("fm.planted").toLowerCase()} {fmtDate(c.planting_date, lang)}{c.growth_stage && `, ${t(`fm.g.${c.growth_stage as "seedling"}`).toLowerCase()}`}</p>
              {c.status === "active" && <Button size="sm" variant="ghost" className="-ml-3" onClick={() => harvest(c)}>{t("fm.mark_harvested")}</Button>}</Row>)}</ul>)}
        </Panel>
        <Panel>
          <PanelTitle sub={treats.data?.length ? t("fx.treat_sum", { n: treats.data.length, v: money(treats.data.reduce((a, x) => a + Number(x.cost), 0), lang) }) : undefined} action={<Button size="sm" variant="outline" onClick={() => setOpen("treatment")}><Plus aria-hidden />{t("fm.add_treatment")}</Button>}>{t("fm.treatments")}</PanelTitle>
          {treats.error ? <ErrorNote error={treats.error} retry={treats.reload} /> : !treats.data ? <Loading /> : !treats.data.length ? <p className="text-muted">{t("fm.no_treatments")}</p> : (
            <ul className="divide-y divide-line">{treats.data.map((x) => <Row key={x.id} title={x.description} remove={() => drop(`treatments/${x.id}`, treats.reload)}><p className="tabular text-[15px] text-muted">{[fmtDate(x.applied_on, lang), x.label && labelName(x.label), Number(x.cost) > 0 && money(Number(x.cost), lang)].filter(Boolean).join(", ")}</p></Row>)}</ul>)}
        </Panel>
      </div>
      <FarmSatellite farm={farm} className="lg:col-span-2" />
      <Modal open={open === "details"} onOpenChange={close} title={t("fm.details")}><DetailsForm farm={farm} done={async () => { await changed(); close(); }} /></Modal>
      <Modal wide open={open === "boundary"} onOpenChange={close} title={t("fm.boundary")}><BoundaryForm farm={farm} done={async () => { await changed(); close(); setNote(t("fm.boundary_changed")); }} /></Modal>
      <Modal open={open === "treatment"} onOpenChange={close} title={t("fm.add_treatment")}><TreatmentForm farm={farm} done={async () => { await treats.reload(); close(); }} /></Modal>
      <Modal open={open !== null && typeof open === "object"} onOpenChange={close} title={t("fm.add_crop")}>{open !== null && typeof open === "object" && <CycleForm farm={farm} cycle={open.cycle} done={async () => { await refresh(); close(); }} />}</Modal>
    </div>
  );
}

function Row({ title, children, edit, remove }: { title: string; children: ReactNode; edit?: () => void; remove: () => void }) {
  const { t } = useI18n();
  return <li className="flex items-start justify-between gap-2 py-3 first:pt-0"><div className="min-w-0"><p className="font-medium break-words">{title}</p>{children}</div><div className="flex">{edit && <Button size="sm" variant="ghost" aria-label={`${t("c.edit")}: ${title}`} onClick={edit}><Pencil aria-hidden /></Button>}<Button size="sm" variant="ghost" aria-label={`${t("c.delete")}: ${title}`} onClick={remove}><Trash2 aria-hidden /></Button></div></li>;
}

/** Shared submit logic of the small dialogs. */
function Submit({ send, children, disabled }: { send: () => Promise<unknown>; children: ReactNode; disabled?: boolean }) {
  const { t } = useI18n();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setError(null); try { await send(); } catch (x) { setError(x as ApiError); } setBusy(false); };
  return <form onSubmit={go} className="grid gap-4">{children}{error && <ErrorNote error={error} />}<Button type="submit" busy={busy} disabled={disabled}>{t("c.save")}</Button></form>;
}
function DetailsForm({ farm, done }: { farm: Farm; done: () => Promise<void> }) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map((k) => [k, farm[k] ?? ""])));
  return <Submit send={async () => { await api(`/farms/${farm.id}`, { method: "PUT", json: clean(v) }); await done(); }}><Details v={v} set={setV} /></Submit>;
}
function BoundaryForm({ farm, done }: { farm: Farm; done: () => Promise<void> }) {
  const [ring, setRing] = useState<LL[]>(() => (farm.boundary.coordinates[0] as LL[]).slice(0, -1));
  const [near] = useState<LL>([farm.lon, farm.lat]);
  return <Submit disabled={ring.length < 3} send={async () => { await api(`/farms/${farm.id}/boundary`, { method: "PUT", json: polygon(ring) }); await done(); }}><Draw ring={ring} setRing={setRing} near={near} /></Submit>;
}

const numOrNull = (x: string | number | null | undefined) => (x === "" || x == null ? null : Number(x));
const cycleJson = (c: Partial<Cycle>) => ({ crop: c.crop, variety: c.variety || null, planting_date: c.planting_date, expected_harvest_date: c.expected_harvest_date || null, growth_stage: c.growth_stage || null, plant_spacing_cm: numOrNull(c.plant_spacing_cm), row_spacing_cm: numOrNull(c.row_spacing_cm), status: c.status ?? "active" });
function CycleForm({ farm, cycle, done }: { farm: Farm; cycle: Cycle | null; done: () => Promise<void> }) {
  const { t } = useI18n();
  const [v, setV] = useState<Partial<Cycle>>(cycle ?? { crop: "", planting_date: isoDay(), status: "active" });
  const on = (k: keyof Cycle) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const text = (k: keyof Cycle) => String(v[k] ?? "");
  return (
    <Submit send={async () => { await api(`/farms/${farm.id}/cycles${cycle ? `/${cycle.id}` : ""}`, { method: cycle ? "PUT" : "POST", json: cycleJson(v) }); await done(); }}>
      <Field label={t("c.crop")}>{(p) => <Select {...p} required value={text("crop")} onChange={on("crop")}><option value="" disabled />{v.crop && !CROPS.includes(v.crop) && <option>{v.crop}</option>}{CROPS.map((c) => [c, cropName(t, c)] as const).sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</Select>}</Field>
      <Field label={t("fm.variety")} optional={t("c.optional")}>{(p) => <Input {...p} maxLength={120} value={text("variety")} onChange={on("variety")} />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fm.planted")}>{(p) => <Input {...p} type="date" required value={text("planting_date")} onChange={on("planting_date")} />}</Field>
        <Field label={t("fm.harvest")} optional={t("c.optional")}>{(p) => <Input {...p} type="date" min={text("planting_date")} value={text("expected_harvest_date")} onChange={on("expected_harvest_date")} />}</Field>
        <Field label={t("fm.stage")} optional={t("c.optional")}>{(p) => <Select {...p} value={text("growth_stage")} onChange={on("growth_stage")}><option value="" />{STAGES.map((s) => <option key={s} value={s}>{t(`fm.g.${s}`)}</option>)}</Select>}</Field>
        <Field label={t("fm.status")}>{(p) => <Select {...p} value={text("status")} onChange={on("status")}>{(["active", "harvested", "abandoned"] as const).map((s) => <option key={s} value={s}>{t(`fm.cs.${s}`)}</option>)}</Select>}</Field>
        <Field label={t("fm.spacing")} optional={t("c.optional")}>{(p) => <Input {...p} type="number" min={1} max={5000} step="any" value={text("plant_spacing_cm")} onChange={on("plant_spacing_cm")} />}</Field>
        <Field label={t("fm.row")} optional={t("c.optional")}>{(p) => <Input {...p} type="number" min={1} max={5000} step="any" value={text("row_spacing_cm")} onChange={on("row_spacing_cm")} />}</Field>
      </div>
    </Submit>
  );
}

function TreatmentForm({ farm, done }: { farm: Farm; done: () => Promise<void> }) {
  const { t, lang } = useI18n();
  const known = useApi<Knowledge[]>(farm.active_cycle ? `/knowledge?crop=${encodeURIComponent(farm.active_cycle.crop)}` : null);
  const [v, setV] = useState({ description: "", applied_on: isoDay(), cost: "", label: "" });
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <Submit send={async () => { await api(`/farms/${farm.id}/treatments`, { method: "POST", json: { crop_cycle_id: farm.active_cycle?.id ?? null, description: v.description, applied_on: v.applied_on, cost: Number(v.cost) || 0, label: v.label || null } }); await done(); }}>
      <Field label={t("fm.what")}>{(p) => <Input {...p} required maxLength={500} value={v.description} onChange={on("description")} />}</Field>
      <Field label={t("fm.disease")}>{(p) => <Select {...p} value={v.label} onChange={on("label")}><option value="">{t("fm.any")}</option>{known.data?.map((k) => <option key={k.id} value={k.id}>{localize(k, lang).disease_name}</option>)}</Select>}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("c.date")}>{(p) => <Input {...p} type="date" required max={isoDay()} value={v.applied_on} onChange={on("applied_on")} />}</Field>
        <Field label={t("fm.cost")} optional={t("c.optional")}>{(p) => <Input {...p} type="number" min={0} step="any" value={v.cost} onChange={on("cost")} />}</Field>
      </div>
    </Submit>
  );
}

/** The farm at a glance: where it is and how big, in the units farmers use. */
function Overview({ farm }: { farm: Farm }) {
  const { t, lang } = useI18n();
  const per = perimeter(farm.boundary);
  const place = [farm.village, farm.district, farm.state].filter(Boolean).join(", ");
  const chips = [
    { k: t("c.acres"), v: num(acres(farm.area_m2), lang, 2) },
    { k: t("fx.guntas"), v: num(guntas(farm.area_m2), lang, 1) },
    { k: t("c.hectares"), v: num(ha(farm.area_m2), lang, 2) },
    { k: t("fx.sqm"), v: num(farm.area_m2, lang) },
  ];
  return (
    <section className="relative overflow-hidden rounded-field bg-linear-to-br from-forest via-emerald-700 to-lime-700 p-5 text-white shadow-md">
      <Sprout aria-hidden className="pointer-events-none absolute -right-6 -bottom-8 size-40 text-white/10" />
      <p className="text-2xl font-bold">{farm.name}</p>
      <p className="text-white/85">{place || t("dx.no_place")}</p>
      <ul className="relative mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">{chips.map((c) => <li key={c.k} className="rounded-field bg-white/15 p-2.5"><p className="tabular text-xl font-bold">{c.v}</p><p className="text-sm text-white/80">{c.k}</p></li>)}</ul>
      <div className="relative mt-3 flex flex-wrap gap-2 text-sm">
        <span className="tabular inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1"><Ruler className="size-4" aria-hidden />{t("fx.perimeter", { n: num(per, lang) })}</span>
        <span className="tabular inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1"><Compass className="size-4" aria-hidden />{farm.lat.toFixed(4)}° N, {farm.lon.toFixed(4)}° E</span>
        {farm.active_cycle && <span className="inline-flex items-center gap-1.5 rounded-full bg-lime-300 px-3 py-1 font-semibold text-lime-950"><Sprout className="size-4" aria-hidden />{cropName(t, farm.active_cycle.crop)}</span>}
      </div>
    </section>
  );
}

/** Where the current crop is in its season: days since planting, days to harvest and the growth stage. */
function Season({ farm, c }: { farm: Farm; c: Cycle }) {
  const { t, lang } = useI18n();
  const s = season(c.planting_date, c.expected_harvest_date);
  const n = plants(farm.area_m2, c.plant_spacing_cm, c.row_spacing_cm);
  const at = STAGES.indexOf((c.growth_stage ?? "") as (typeof STAGES)[number]);
  return (
    <Panel className="border-lime-200 bg-linear-to-b from-lime-50 to-paper">
      <PanelTitle sub={t("fx.season_sub")}><span className="inline-flex items-center gap-2"><CalendarDays className="size-5 text-lime-700" aria-hidden />{t("fx.season", { crop: `${cropName(t, c.crop)}${c.variety ? ` (${c.variety})` : ""}` })}</span></PanelTitle>
      {s && <>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="tabular text-4xl font-bold text-lime-800">{t("dx.day_n", { n: s.days })}</p>
          <p className="tabular text-[15px] font-medium">{s.left == null ? t("dx.no_harvest_date") : s.left > 0 ? t("dx.days_left", { n: s.left }) : t("dx.harvest_due")}</p>
        </div>
        {s.pct != null && <div aria-hidden className="mt-2 h-3 overflow-hidden rounded-full bg-line/40"><div className="h-full rounded-full bg-linear-to-r from-lime-400 via-emerald-500 to-amber-500" style={{ width: `${Math.max(3, s.pct)}%` }} /></div>}
        <div className="tabular mt-1 flex justify-between text-sm text-muted"><span>{t("fm.planted")} {fmtDate(c.planting_date, lang)}</span>{c.expected_harvest_date && <span>{fmtDate(c.expected_harvest_date, lang)}</span>}</div>
      </>}
      <ol className="mt-4 grid grid-cols-5 gap-1">{STAGES.map((g, i) => (
        <li key={g} className="text-center">
          <span aria-hidden className={cn("mx-auto grid size-8 place-items-center rounded-full text-sm font-bold", at < 0 ? "bg-line/60 text-muted" : i < at ? "bg-emerald-500 text-white" : i === at ? "bg-lime-500 text-lime-950 ring-4 ring-lime-200" : "bg-line/60 text-muted")}>{i < at ? "✓" : i + 1}</span>
          <span className={cn("mt-1 block text-xs leading-tight", i === at ? "font-bold text-lime-900" : "text-muted")}>{t(`fm.g.${g}`)}</span>
        </li>))}
      </ol>
      {at < 0 && <p className="mt-2 text-sm text-muted">{t("fx.no_stage")}</p>}
      {n != null && <p className="tabular mt-4 rounded-field bg-emerald-50 p-3 text-[15px] text-emerald-900">{t("fx.plants", { n: num(n, lang), p: Number(c.plant_spacing_cm), r: Number(c.row_spacing_cm) })}</p>}
    </Panel>
  );
}

/** What the scans of this farm found. */
function Health({ farm }: { farm: Farm }) {
  const { t, lang } = useI18n();
  const scans = useApi<ScanRow[]>(`/scans?farm_id=${farm.id}&limit=100`);
  const done = (scans.data ?? []).filter((x) => x.status === "completed");
  const sick = done.filter((x) => x.diseases.length > 0);
  const counts = new Map<string, number>();
  sick.forEach((x) => x.diseases.forEach((d) => counts.set(d, (counts.get(d) ?? 0) + 1)));
  const last = done[0];
  return (
    <Panel>
      <PanelTitle sub={t("fx.health_sub")} action={<Button asChild size="sm" variant="outline"><Link href="/scan"><ScanLine aria-hidden />{t("d.new_scan")}</Link></Button>}>{t("fx.health")}</PanelTitle>
      {scans.error ? <ErrorNote error={scans.error} retry={scans.reload} /> : !scans.data ? <Loading /> : !done.length ? <p className="text-muted">{t("fx.no_scans")}</p> : <>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-field bg-sky-50 p-2.5"><p className="tabular text-2xl font-bold text-sky-900">{done.length}</p><p className="text-xs text-sky-900/80">{t("fx.checks")}</p></div>
          <div className="rounded-field bg-emerald-50 p-2.5"><p className="tabular text-2xl font-bold text-emerald-800">{done.length - sick.length}</p><p className="text-xs text-emerald-900/80">{t("d.no_disease")}</p></div>
          <div className="rounded-field bg-rose-50 p-2.5"><p className="tabular text-2xl font-bold text-rose-800">{sick.length}</p><p className="text-xs text-rose-900/80">{t("fx.with_disease")}</p></div>
        </div>
        <div aria-hidden className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-line/40"><div className="bg-emerald-500" style={{ width: `${((done.length - sick.length) / done.length) * 100}%` }} /><div className="bg-rose-500" style={{ width: `${(sick.length / done.length) * 100}%` }} /></div>
        <p className="mt-3 text-[15px] font-semibold">{t("fx.recent")}</p>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">{done.slice(0, 14).reverse().map((x) => (
          <li key={x.id}><Link href={`/scan?id=${x.id}`} title={`${fmtDate(x.captured_at, lang)}: ${x.diseases.length ? x.diseases.map(labelName).join(", ") : t("d.no_disease")}`} className={cn("grid size-8 place-items-center rounded-full text-white hover:ring-2 hover:ring-offset-1", x.diseases.length ? "bg-rose-500 hover:ring-rose-300" : "bg-emerald-500 hover:ring-emerald-300")}>{x.diseases.length ? <Bug className="size-4" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}<span className="sr-only">{fmtDate(x.captured_at, lang)}</span></Link></li>))}
        </ul>
        {counts.size > 0 && <ul className="mt-3 grid gap-1.5">{[...counts].sort((a, b) => b[1] - a[1]).map(([d, n]) => <li key={d} className="flex justify-between gap-2 rounded-field bg-rose-50/70 px-3 py-1.5 text-[15px]"><span className="font-medium text-rose-900">{labelName(d)}</span><span className="tabular text-rose-900/80">{t("dx.scans_n", { n })}</span></li>)}</ul>}
        {last && <p className="mt-3 text-[15px] text-muted">{t("fx.last", { date: fmtDate(last.captured_at, lang) })} <Link href={`/scan?id=${last.id}`} className="font-semibold text-forest underline underline-offset-3">{t("fx.open")}</Link></p>}
      </>}
    </Panel>
  );
}
