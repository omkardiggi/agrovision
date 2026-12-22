"use client";
import { ArrowLeft, FileDown, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { labelName } from "@/components/app-shell";
import { KnowledgePanel } from "@/components/knowledge";
import { ScanSummary } from "@/components/scan-summary";
import { ScanViewer } from "@/components/scan-viewer";
import { Button } from "@/components/ui/button";
import { ErrorNote, Loading, Notice, PageHead, Panel, PanelTitle } from "@/components/ui/misc";
import { api, apiBlob, ApiError, media, useApi } from "@/lib/api";
import { fmtTime, num, pct } from "@/lib/format";
import { cropName, tr, useI18n } from "@/lib/i18n";
import type { Region, Scan, ScanImage } from "@/lib/types";
import { cn } from "@/lib/utils";

const BADGE = { agreed: "bg-emerald-soft text-forest", resolved: "bg-emerald-soft text-forest", single_model: "bg-info-soft text-ink", uncertain: "bg-amber-100 text-amber-900" } as const;

/** How far the models support a disease, in the terms used for single areas. */
const SUPPORT: Record<string, keyof typeof BADGE> = { both_models: "agreed", validated_rule: "resolved", detector_only: "single_model", classifier_only: "single_model" };

/** "Tomato: Early blight", so that the same disease on two crops does not read twice. */
const withCrop = (t: ReturnType<typeof useI18n>["t"], label: string) => `${cropName(t, label.split("__")[0])}: ${labelName(label)}`;

export function ScanResult({ id }: { id: string }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const { data: s, error, reload } = useApi<Scan>(`/scans/${id}`);
  const [pos, setPos] = useState(0);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [bad, setBad] = useState<ApiError | null>(null);
  const waiting = s?.status === "queued" || s?.status === "processing";
  useEffect(() => { if (!waiting) return; const i = setInterval(reload, 1000); return () => clearInterval(i); }, [waiting, reload]);
  if (error && !s) return <><PageHead title={t("s.title")} /><ErrorNote error={error} retry={reload} /></>;
  if (!s) return <Loading />;
  const image = s.images[pos] ?? s.images[0];
  const confirmed = new Set(s.images.flatMap((i) => i.report?.diseases.map((d) => d.label) ?? []));
  const download = async () => {
    setPdfBusy(true); setBad(null);
    try {
      const u = URL.createObjectURL(await apiBlob(`/scans/${id}/report.pdf`));
      Object.assign(document.createElement("a"), { href: u, download: `agrovision-scan-${id.slice(0, 8)}.pdf` }).click();
      setTimeout(() => URL.revokeObjectURL(u), 10_000);
    } catch (e) { setBad(e as ApiError); }
    setPdfBusy(false);
  };
  const remove = async () => {
    if (!confirm(t("c.confirm_delete"))) return;
    try { await api(`/scans/${id}`, { method: "DELETE" }); router.replace("/scan"); } catch (e) { setBad(e as ApiError); }
  };
  return (
    <>
      <Link href="/scan" className="mb-2 inline-flex min-h-9 items-center gap-1.5 font-medium text-emerald hover:underline"><ArrowLeft className="size-4" aria-hidden />{t("s.new")}</Link>
      <PageHead title={t("s.result")} intro={[s.farm_name, fmtTime(s.captured_at, lang)].filter(Boolean).join(", ")}>
        {s.status === "completed" && <Button variant="outline" busy={pdfBusy} onClick={download}>{!pdfBusy && <FileDown aria-hidden />}{t(pdfBusy ? "s.pdf_wait" : "s.pdf")}</Button>}
        {!waiting && <Button variant="ghost" size="icon" aria-label={t("c.delete")} onClick={remove}><Trash2 aria-hidden /></Button>}
      </PageHead>
      {bad && <ErrorNote error={bad} className="mb-4" />}
      {waiting && (
        <Panel role="status"><p className="mb-4 text-lg font-medium">{t(s.status === "queued" ? "s.queued" : "s.processing")}</p>
          <ul className="flex flex-wrap gap-3">{s.images.map((i) => <li key={i.id} className="relative overflow-hidden rounded-field"><img src={media(i.original_url)} alt="" className="h-40 opacity-80" /><span aria-hidden className="scanline" /></li>)}</ul>
        </Panel>
      )}
      {s.status === "failed" && <Notice tone="error" title={t("s.failed")}>{s.error}</Notice>}
      {s.status === "completed" && image && <>
        <ScanSummary scan={s} />
        {s.images.length > 1 && <ul className="mb-4 flex gap-2 overflow-x-auto p-1">{s.images.map((i, n) => (
          <li key={i.id} className="shrink-0"><button type="button" aria-pressed={i === image} aria-label={t("s.photo", { n: n + 1 })} onClick={() => setPos(n)} className={cn("block overflow-hidden rounded-field", i === image && "outline-3 outline-emerald")}>
            <img src={media(i.original_url)} alt="" className="h-16 w-20 object-cover" />{i.frame_time_s != null && <span className="tabular block bg-paper text-sm">{t("s.second", { n: num(i.frame_time_s, lang, 1) })}</span>}</button></li>))}</ul>}
        <ImageResult key={image.id} scan={s} image={image} />
        <details className="group mt-4">
          <summary className="cursor-pointer rounded-field border border-line bg-paper px-4 py-3 text-lg font-semibold hover:border-emerald">{t("p.full")}</summary>
          <div className="mt-4 grid gap-4">
          {Object.values(s.knowledge).sort((a, b) => Number(confirmed.has(b.id)) - Number(confirmed.has(a.id))).map((k) => <KnowledgePanel key={k.id} k={k} possible={!confirmed.has(k.id)} />)}
          {s.knowledge_missing.map((k) => <Notice key={k}>{t("k.missing", { name: labelName(k) })}</Notice>)}
          </div>
        </details>
      </>}
    </>
  );
}

function ImageResult({ scan, image }: { scan: Scan; image: ScanImage }) {
  const { t, lang } = useI18n();
  const [active, setActive] = useState<number | null>(null);
  const r = image.report;
  if (!r) return <Notice tone="error" title={t("s.failed")}>{image.error}</Notice>;
  const warnings = [...new Set([...r.warnings, ...(r.quality?.warnings ?? [])])];
  const sev = r.segmentation, w = r.image_classification, away = Object.keys(r.unavailable);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[1.35fr_1fr]">
      <Panel><ScanViewer scanId={scan.id} image={image} active={active} onActive={setActive} /></Panel>
      <div className="grid gap-4">
        {r.status === "rejected" && <Notice tone="warn">{tr(t, "s.rej.", r.rejection_reason ?? "image_quality")}</Notice>}
        {r.status === "completed" && (
          <Panel>
            {r.diseases.length ? <ul className="grid gap-3">{r.diseases.map((d) => <li key={d.label}><p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-semibold">{d.name}{SUPPORT[d.agreement] && <span className={cn("rounded-[3px] px-2 py-0.5 text-sm font-medium", BADGE[SUPPORT[d.agreement]])}>{t(`s.r.${SUPPORT[d.agreement]}`)}</span>}</p><p className="text-muted">{cropName(t, d.crop)}{d.region_count > 0 && `, ${t("s.leaves", { n: d.region_count })}`}</p></li>)}</ul>
              : r.possible?.length ? <>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-semibold">{t("s.possible", { list: r.possible.map((p) => withCrop(t, p.label)).join(" / ") })}</p>
                <p className="mt-1 text-muted">{t("s.possible_note")}</p></>
              : <><p className="text-2xl font-semibold">{t("s.none_found")}</p><p className="mt-1 text-muted">{t("s.none_note")}</p></>}
            {sev && (
              <div className="mt-5 border-t border-line pt-4">
                <p className="font-medium">{t("s.severity")}</p>
                {sev.severity_percent == null ? <p className="text-muted">{t("s.severity_na")}</p> : <>
                  <p className="tabular text-4xl font-semibold">{num(sev.severity_percent, lang, 1)}%</p>
                  <div aria-hidden className="mt-1 h-2.5 overflow-hidden rounded-[2px] bg-emerald-soft"><div className="h-full bg-danger" style={{ width: `${Math.min(100, sev.severity_percent)}%` }} /></div>
                  <p className="mt-2 text-[15px] text-muted">{t("s.severity_note")}</p></>}
                {sev.per_disease.length > 1 && <ul className="tabular mt-2 grid gap-1">{sev.per_disease.map((p) => <li key={p.label} className="flex justify-between gap-4"><span>{p.name}</span><span>{p.severity_percent == null ? "–" : `${num(p.severity_percent, lang, 1)}%`}</span></li>)}</ul>}
              </div>
            )}
          </Panel>
        )}
        {warnings.length > 0 && <Notice tone="warn"><ul className="grid gap-1">{warnings.map((x) => <li key={x}>{tr(t, "s.w.", x)}</li>)}</ul></Notice>}
        {r.regions.length > 0 && (
          <Panel>
            <PanelTitle sub={t("s.scores_note")}>{t("s.findings")}</PanelTitle>
            <ol className="grid gap-2">{r.regions.map((x, i) => <RegionRow key={x.id} r={x} n={i + 1} on={active === x.id} toggle={() => setActive(active === x.id ? null : x.id)} />)}</ol>
            {r.fusion_validated === false && <p className="mt-3 text-[15px] text-muted">{t("s.unvalidated")}</p>}
          </Panel>
        )}
        {w && (
          <Panel>
            <PanelTitle sub={`${t("s.classifier")}, ${t("s.closest").toLowerCase()}`}>{t("s.whole")}</PanelTitle>
            <ul className="tabular grid gap-1.5">{w.top_k.map((k) => <li key={k.label} className="flex justify-between gap-4"><span>{cropName(t, k.label.split("__")[0])}: {labelName(k.label)}</span><span>{pct(k.confidence)}</span></li>)}</ul>
          </Panel>
        )}
        <details className="px-1 text-[15px] text-muted">
          <summary className="cursor-pointer">{t("s.versions")}</summary>
          <dl className="mt-2 grid gap-1">{Object.entries(r.models).map(([k, v]) => <div key={k}><dt className="inline font-medium">{tr(t, "s.m.", k)}: </dt><dd className="inline">{String(v)}</dd></div>)}</dl>
          {away.length > 0 && <p className="mt-2">{t("s.missing_models", { list: away.map((k) => tr(t, "s.m.", k)).join(", ") })}</p>}
        </details>
      </div>
    </div>
  );
}

/** The candidates of an area the models disagree on, the higher-scoring answer first. */
const ranked = (r: Region) => [...r.candidates].sort((a, b) => score(r, b) - score(r, a));
const score = (r: Region, l: string) => Math.max(l === r.detector_label ? r.detector_confidence : 0, l === r.classifier_label ? r.classifier_confidence ?? 0 : 0);

function RegionRow({ r, n, on, toggle }: { r: Region; n: number; on: boolean; toggle: () => void }) {
  const { t, lang } = useI18n();
  return (
    <li><button type="button" aria-pressed={on} onClick={toggle} className={cn("w-full rounded-field border border-line px-3 py-2.5 text-left hover:border-emerald", on && "border-emerald bg-emerald-soft/50")}>
      <span className="flex items-start justify-between gap-3">
        <span className="font-medium"><span className="tabular mr-2 text-muted">{n}</span>{r.status === "uncertain" ? t("s.could_be", { list: ranked(r).map((c) => withCrop(t, c)).join(" / ") }) : withCrop(t, r.label)}</span>
        <span className={cn("shrink-0 rounded-[3px] px-2 py-0.5 text-sm font-medium", BADGE[r.status])}>{t(`s.r.${r.status}`)}</span>
      </span>
      <span className="tabular mt-1 flex flex-wrap gap-x-4 text-[15px] text-muted">
        <span>{t("s.detector")}: {withCrop(t, r.detector_label)} {pct(r.detector_confidence)}</span>
        {r.classifier_label && <span>{t("s.classifier")}: {withCrop(t, r.classifier_label)} {pct(r.classifier_confidence)}</span>}
        {r.visible_affected_percent != null && <span>{t("s.affected")}: {num(r.visible_affected_percent, lang, 1)}%</span>}
      </span>
      {r.reason?.startsWith("same_disease_") && <span className="mt-1 block text-[15px] text-muted">{tr(t, "s.reason.", r.reason)}</span>}
    </button></li>
  );
}
