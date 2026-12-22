"use client";
import { useState, type ReactNode } from "react";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDate, money, num } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { IndexName, WeatherDay } from "@/lib/types";
import { Button } from "./ui/button";

const C = { grid: "#dcdccb", text: "#55625a", a: "var(--color-data-1)", b: "var(--color-data-2)", c: "var(--color-data-3)" };
const tick = { fill: C.text, fontSize: 13 };
const short = { day: "numeric", month: "short" } as const;

type Cell = string | number;
/** Every chart can be read as a table too. */
export function ChartBox({ label, children, head, rows, legend }: { label: string; children: ReactNode; head: string[]; rows: Cell[][]; legend?: ReactNode }) {
  const { t } = useI18n();
  const [table, setTable] = useState(false);
  return (
    <figure aria-label={label}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap gap-x-4 gap-y-1 text-[15px]">{legend}</div><Button variant="ghost" size="sm" onClick={() => setTable(!table)}>{t(table ? "c.chart" : "c.table")}</Button></div>
      {table ? <DataTable head={head} rows={rows} /> : children}
    </figure>
  );
}
export function DataTable({ head, rows }: { head: string[]; rows: (Cell | ReactNode)[][] }) {
  return (
    <div className="max-h-80 overflow-auto"><table className="tabular w-full text-left text-[15px]">
      <thead><tr>{head.map((h, i) => <th key={i} scope="col" className="sticky top-0 border-b border-line bg-paper py-2 pr-4 font-medium text-muted">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border-b border-line/70 py-2 pr-4 align-top">{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}
export const Key = ({ color, children, line, dashed }: { color: string; children: ReactNode; line?: boolean; dashed?: boolean }) => <span className="inline-flex items-center gap-2"><span aria-hidden className={line || dashed ? "h-0.5 w-4" : "size-3 rounded-[2px]"} style={dashed ? { backgroundImage: `linear-gradient(90deg, ${color} 60%, transparent 60%)`, backgroundSize: "6px 2px" } : { background: color }} />{children}</span>;

type TipProps = { active?: boolean; payload?: readonly { payload?: unknown }[] };
function Tip<R>({ active, payload, render }: TipProps & { render: (r: R) => ReactNode }) {
  const r = payload?.[0]?.payload as R | undefined;
  return active && r ? <div className="tabular rounded-field border border-line bg-paper px-3 py-2 text-[15px] shadow-md">{render(r)}</div> : null;
}

export type Trend = { day: string; mean: number; p10: number; p90: number };
export function TrendChart({ data, index, name }: { data: Trend[]; index: IndexName; name: string }) {
  const { t, lang } = useI18n();
  const rows = data.map((d) => ({ ...d, x: new Date(d.day).getTime(), band: [d.p10, d.p90] as [number, number] }));
  return (
    <ChartBox label={`${t("m.trend")}: ${name}`} head={[t("c.date"), t("m.mean"), t("m.range")]} rows={data.map((d) => [fmtDate(d.day, lang), d.mean.toFixed(2), `${d.p10.toFixed(2)} – ${d.p90.toFixed(2)}`])}
      legend={<><Key line color={C.a}>{t("m.mean")} ({index.toUpperCase()})</Key><Key color="color-mix(in srgb, var(--color-data-1) 22%, white)">{t("m.range")}</Key></>}>
      <ResponsiveContainer width="100%" height={240}>
        <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -14 }}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="x" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(v: number) => fmtDate(new Date(v).toISOString(), lang, short)} tick={tick} tickLine={false} axisLine={{ stroke: C.grid }} minTickGap={36} />
          <YAxis tick={tick} tickLine={false} axisLine={false} domain={["auto", "auto"]} tickFormatter={(v: number) => v.toFixed(2)} />
          <Tooltip cursor={{ stroke: C.text, strokeWidth: 1 }} content={<Tip<Trend> render={(r) => <><p className="text-muted">{fmtDate(r.day, lang)}</p><p><b>{r.mean.toFixed(2)}</b> {t("m.mean")}</p><p>{r.p10.toFixed(2)} – {r.p90.toFixed(2)}</p></>} />} />
          <Area dataKey="band" stroke="none" fill={C.a} fillOpacity={0.2} isAnimationActive={false} activeDot={false} />
          <Line dataKey="mean" stroke={C.a} strokeWidth={2} dot={{ r: 4, fill: C.a, stroke: "#fdfcf7", strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartBox>
  );
}

/** Three small charts on one time axis, because the measures have different units. */
export function WeatherCharts({ days, today }: { days: WeatherDay[]; today: string }) {
  const { t, lang } = useI18n();
  const rows = days.map((d) => ({ ...d, temp: [d.temp_min, d.temp_max] as [number, number] }));
  const charts = [
    { key: "temp", title: `${t("r.temp")} (°C)`, color: C.b, domain: undefined },
    { key: "rainfall_mm", title: `${t("r.rain")} (mm)`, color: C.c, domain: [0, "auto"] as [number, "auto"] },
    { key: "humid_hours", title: `${t("r.humid")} (h)`, color: C.a, domain: [0, 24] as [number, number] },
  ];
  return (
    <ChartBox label={t("r.weather")} head={[t("c.date"), t("r.temp"), t("r.rain"), t("r.humid")]} rows={days.map((d) => [fmtDate(d.day, lang, short), `${num(d.temp_min, lang, 1)}–${num(d.temp_max, lang, 1)} °C`, `${num(d.rainfall_mm, lang, 1)} mm`, `${num(d.humid_hours, lang)} h`])} legend={<span className="text-muted">{t("r.forecast_from")}</span>}>
      <div className="grid gap-4 md:grid-cols-3">{charts.map((c) => (
        <div key={c.key}><h3 className="text-[15px] font-medium">{c.title}</h3>
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={rows} syncId="weather" margin={{ top: 8, right: 4, bottom: 0, left: -20 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="day" tickFormatter={(v: string) => fmtDate(v, lang, short)} tick={tick} tickLine={false} axisLine={{ stroke: C.grid }} minTickGap={40} />
              <YAxis tick={tick} tickLine={false} axisLine={false} domain={c.domain} />
              <Tooltip cursor={{ fill: "#1c262112" }} content={<Tip<WeatherDay> render={(r) => <><p className="text-muted">{fmtDate(r.day, lang, short)}</p><p>{num(r.temp_min, lang, 1)}–{num(r.temp_max, lang, 1)} °C</p><p>{num(r.rainfall_mm, lang, 1)} mm</p><p>{num(r.humid_hours, lang)} h</p></>} />} />
              <ReferenceLine x={today} stroke={C.text} strokeDasharray="4 3" />
              <Bar dataKey={c.key} fill={c.color} radius={c.key === "temp" ? 3 : [3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>))}
      </div>
    </ChartBox>
  );
}

type Year = { year: number; revenue: number; expenses: number; profit: number };
export function YearChart({ data }: { data: Year[] }) {
  const { t, lang } = useI18n();
  return (
    <ChartBox label={t("f.by_year")} head={["", t("f.revenue"), t("d.expenses"), t("f.profit")]} rows={data.map((d) => [d.year, money(d.revenue, lang), money(d.expenses, lang), money(d.profit, lang)])} legend={<><Key color={C.a}>{t("f.revenue")}</Key><Key color={C.b}>{t("d.expenses")}</Key></>}>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 4 }} barGap={2}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="year" tick={tick} tickLine={false} axisLine={{ stroke: C.grid }} />
          <YAxis tick={tick} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => v.toLocaleString("en-IN", { notation: "compact" })} />
          <Tooltip cursor={{ fill: "#1c262112" }} content={<Tip<Year> render={(r) => <><p className="text-muted">{r.year}</p><p>{t("f.revenue")}: {money(r.revenue, lang)}</p><p>{t("d.expenses")}: {money(r.expenses, lang)}</p><p><b>{t("f.profit")}: {money(r.profit, lang)}</b></p></>} />} />
          <Bar dataKey="revenue" fill={C.a} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
          <Bar dataKey="expenses" fill={C.b} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartBox>
  );
}

/** Labelled bars for a few amounts. The values are always written out. */
export function AmountBars({ items, color = C.a }: { items: { label: string; value: number }[]; color?: string }) {
  const { lang } = useI18n();
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  return <ul className="grid gap-3">{items.map((i) => (
    <li key={i.label}><div className="mb-1 flex justify-between gap-3"><span>{i.label}</span><span className="tabular font-medium">{money(i.value, lang)}</span></div>
      <div aria-hidden className="h-2.5 rounded-r-[4px]" style={{ width: `${Math.max(1, (Math.abs(i.value) / max) * 100)}%`, background: i.value < 0 ? "var(--color-danger)" : color }} /></li>))}</ul>;
}

/** Field vigour (NDVI) date by date, and the straight-line estimate for the next 3 weeks, dashed. */
export type Outlook = { day: string; mean?: number; p10?: number; p90?: number; est?: number; low?: number; high?: number };
export function OutlookChart({ data, today, labels }: { data: Outlook[]; today: string; labels: { mean: string; range: string; estimate: string; today: string; title: string } }) {
  const { t, lang } = useI18n();
  const rows = data.map((d) => ({ ...d, x: new Date(d.day + "T12:00:00").getTime(), band: d.p10 !== undefined ? [d.p10, d.p90] : undefined, eband: d.low !== undefined ? [d.low, d.high] : undefined }));
  const f = (v?: number) => (v === undefined ? "" : v.toFixed(2));
  return (
    <ChartBox label={labels.title} head={[t("c.date"), labels.mean, labels.range, labels.estimate]}
      rows={data.map((d) => [fmtDate(d.day, lang), f(d.mean), d.p10 !== undefined ? `${f(d.p10)} – ${f(d.p90)}` : "", d.est !== undefined ? `${f(d.est)} (${f(d.low)} – ${f(d.high)})` : ""])}
      legend={<><Key line color={C.a}>{labels.mean}</Key><Key color="color-mix(in srgb, var(--color-data-1) 22%, white)">{labels.range}</Key><Key dashed color={C.text}>{labels.estimate}</Key></>}>
      <ResponsiveContainer width="100%" height={260}>
        <ComposedChart data={rows} margin={{ top: 16, right: 12, bottom: 0, left: -14 }}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="x" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(v: number) => fmtDate(new Date(v).toISOString(), lang, short)} tick={tick} tickLine={false} axisLine={{ stroke: C.grid }} minTickGap={36} />
          <YAxis tick={tick} tickLine={false} axisLine={false} domain={[(m: number) => Math.max(-0.2, Math.floor((m - 0.05) * 10) / 10), (m: number) => Math.min(1, Math.ceil((m + 0.05) * 10) / 10)]} tickFormatter={(v: number) => v.toFixed(1)} />
          <ReferenceLine x={new Date(today + "T12:00:00").getTime()} stroke={C.text} strokeDasharray="2 3" label={{ value: labels.today, position: "top", fill: C.text, fontSize: 13 }} />
          <Tooltip cursor={{ stroke: C.text, strokeWidth: 1 }} content={<Tip<Outlook> render={(r) => <><p className="text-muted">{fmtDate(r.day, lang)}</p>{r.mean !== undefined && <p><b>{f(r.mean)}</b> {labels.mean}</p>}{r.p10 !== undefined && <p>{f(r.p10)} – {f(r.p90)}</p>}{r.est !== undefined && r.mean === undefined && <p><b>{f(r.est)}</b> {labels.estimate} ({f(r.low)} – {f(r.high)})</p>}</>} />} />
          <Area dataKey="band" stroke="none" fill={C.a} fillOpacity={0.2} isAnimationActive={false} activeDot={false} connectNulls />
          <Area dataKey="eband" stroke="none" fill={C.text} fillOpacity={0.12} isAnimationActive={false} activeDot={false} connectNulls />
          <Line dataKey="mean" stroke={C.a} strokeWidth={2} dot={{ r: 4, fill: C.a, stroke: "#fdfcf7", strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} connectNulls />
          <Line dataKey="est" stroke={C.text} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={{ r: 5 }} isAnimationActive={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartBox>
  );
}
