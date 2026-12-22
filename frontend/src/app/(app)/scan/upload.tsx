"use client";
import { Camera, ImagePlus, LocateFixed, ScanLine, Video, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { labelName } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Check, Field, Select } from "@/components/ui/form";
import { ErrorNote, Loading, Notice, PageHead, Panel, PanelTitle } from "@/components/ui/misc";
import { api, ApiError, media, useApi } from "@/lib/api";
import { useFarm } from "@/lib/farm";
import { fmtTime } from "@/lib/format";
import { cropName, useI18n } from "@/lib/i18n";
import type { Models, ScanRow, Supported } from "@/lib/types";
import { cn } from "@/lib/utils";

const IMG = ["image/jpeg", "image/png", "image/webp"], VID = ["video/mp4", "video/webm", "video/quicktime"], MB = 2 ** 20;
const isVideo = (f: File) => VID.includes(f.type);

export function ScanUpload() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const { farm, farms } = useFarm();
  const models = useApi<Models>("/models", { auth: false });
  const supported = useApi<Supported>("/supported", { auth: false });
  const history = useApi<ScanRow[]>("/scans?limit=24");
  const [files, setFiles] = useState<File[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [farmId, setFarmId] = useState<string | null>(null);
  const [crop, setCrop] = useState("");
  const [pos, setPos] = useState<{ lat: number; lon: number } | null>(null);
  const [posBad, setPosBad] = useState(false);
  const [conf, setConf] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const pick = useRef<HTMLInputElement>(null), cam = useRef<HTMLInputElement>(null), vid = useRef<HTMLInputElement>(null);
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const chosen = farmId ?? farm?.id ?? "";
  const m = models.data;
  const ready = Boolean(m && (["classification", "detection"] as const).some((k) => ["available", "loaded"].includes(m[k].state)));

  const add = (list: FileList | null) => {
    if (!list) return;
    const bad: string[] = [], ok: File[] = [];
    for (const f of Array.from(list)) {
      if (!isVideo(f) && !IMG.includes(f.type)) bad.push(t("s.bad_type", { name: f.name }));
      else if (f.size > (isVideo(f) ? 80 : 15) * MB) bad.push(t("s.too_big", { name: f.name }));
      else ok.push(f);
    }
    const v = ok.find(isVideo);
    const next = v ? [v] : [...files.filter((f) => !isVideo(f)), ...ok];
    if (next.length > 10) bad.push(t("s.too_many"));
    setFiles(next.slice(0, 10)); setProblems(bad); setError(null);
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); };
  const locate = () => {
    setPosBad(false);
    if (pos) return setPos(null);
    if (!navigator.geolocation) return setPosBad(true);
    navigator.geolocation.getCurrentPosition((p) => setPos({ lat: p.coords.latitude, lon: p.coords.longitude }), () => setPosBad(true), { enableHighAccuracy: true, timeout: 15000 });
  };
  const start = async () => {
    const d = new FormData();
    files.forEach((f) => d.append("files", f));
    if (chosen) d.set("farm_id", chosen);
    const cycle = farms.data?.find((f) => f.id === chosen)?.active_cycle;
    if (cycle) d.set("crop_cycle_id", cycle.id);
    if (pos) { d.set("lat", String(pos.lat)); d.set("lon", String(pos.lon)); }
    if (crop) d.set("stated_crop", crop);
    if (conf != null) d.set("confidence", String(conf));
    setBusy(true); setError(null);
    try { router.push(`/scan?id=${(await api<{ id: string }>("/scans", { method: "POST", form: d })).id}`); }
    catch (e) { setError(e as ApiError); setBusy(false); }
  };
  const input = (ref: typeof pick, p: { accept: string; multiple?: boolean; capture?: "environment"; "data-testid"?: string }) => <input ref={ref} type="file" hidden {...p} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />;

  return (
    <>
      <PageHead title={t("s.title")} intro={t("s.intro")} />
      {models.error && <ErrorNote error={models.error} retry={models.reload} className="mb-4" />}
      {m && !ready && (
        <Notice tone="warn" title={t("s.no_model")} className="mb-5">
          <p>{t("s.no_model_text")}</p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">{(Object.keys(m) as (keyof Models)[]).map((k) => <div key={k} className="contents"><dt className="font-medium">{t(`s.m.${k}`)}</dt><dd>{t(`s.st.${m[k].state}`)}{m[k].state === "invalid" && m[k].message ? `: ${m[k].message}` : ""}</dd></div>)}</dl>
        </Notice>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[1.7fr_1fr]">
        <Panel>
          <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop} className={cn("grid place-items-center gap-4 rounded-field border-2 border-dashed border-forest/35 bg-ivory px-4 py-9 text-center", over && "border-emerald bg-emerald-soft")}>
            <ScanLine className="size-10 text-emerald" aria-hidden />
            <div><p className="text-lg font-medium">{t("s.drop")}</p><p className="mt-1 text-[15px] text-muted">{t("s.formats")}</p></div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={() => cam.current?.click()}><Camera aria-hidden />{t("s.camera")}</Button>
              <Button variant="outline" onClick={() => pick.current?.click()}><ImagePlus aria-hidden />{t("s.choose")}</Button>
              <Button variant="outline" onClick={() => vid.current?.click()}><Video aria-hidden />{t("s.video")}</Button>
            </div>
            {input(pick, { accept: IMG.join(","), multiple: true, "data-testid": "files" })}
            {input(cam, { accept: "image/*", capture: "environment" })}
            {input(vid, { accept: VID.join(",") })}
          </div>
          {problems.map((p) => <p key={p} role="alert" className="mt-2 text-danger">{p}</p>)}
          {files.length > 0 && <>
            <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{files.map((f, i) => (
              <li key={urls[i]} className="relative overflow-hidden rounded-field bg-ink">
                {isVideo(f) ? <video src={urls[i]} controls muted className="aspect-square w-full object-contain" /> : <img src={urls[i]} alt={f.name} className="aspect-square w-full object-cover" />}
                <button type="button" aria-label={t("s.remove", { name: f.name })} onClick={() => setFiles(files.filter((x) => x !== f))} className="absolute top-1 right-1 grid size-9 place-items-center rounded-field bg-forest-deep/80 text-ivory hover:bg-danger"><X className="size-5" aria-hidden /></button>
              </li>))}</ul>
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => setFiles([])}>{t("s.clear")}</Button>
          </>}
        </Panel>
        <Panel className="grid gap-4">
          <Field label={t("s.link_farm")}>{(p) => <Select {...p} value={chosen} disabled={!farms.data?.length } onChange={(e) => setFarmId(e.target.value)}><option value="">{t("c.no_farm")}</option>{farms.data?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>}</Field>
          <Field label={t("s.stated")} optional={t("c.optional")}>{(p) => <Select {...p} value={crop} onChange={(e) => setCrop(e.target.value)}><option value="">{t("s.stated_unknown")}</option>{supported.data?.crops.map((c) => <option key={c.crop} value={c.crop}>{cropName(t, c.crop)}</option>)}</Select>}</Field>
          <div><Button variant={pos ? "primary" : "outline"} aria-pressed={Boolean(pos)} onClick={locate}><LocateFixed aria-hidden />{t(pos ? "s.location_on" : "s.use_location")}</Button>{posBad && <p role="alert" className="mt-1 text-[15px] text-danger">{t("s.location_failed")}</p>}</div>
          <details className="rounded-field border border-line px-3 py-2">
            <summary className="cursor-pointer py-1 font-medium">{t("s.advanced")}</summary>
            <Check label={t("s.custom")} checked={conf != null} onChange={(e) => setConf(e.target.checked ? 0.35 : null)} />
            {conf == null ? <p className="pb-1 text-[15px] text-muted">{t("s.default")}</p> : <label className="block pb-2"><span className="text-[15px]">{t("s.confidence")}: <b className="tabular">{Math.round(conf * 100)}%</b></span><input type="range" min={0.05} max={0.95} step={0.05} value={conf} onChange={(e) => setConf(+e.target.value)} className="mt-1 w-full accent-emerald" /></label>}
          </details>
          {error && <ErrorNote error={error} />}
          <Button size="lg" disabled={!files.length || !ready} busy={busy} onClick={start}>{t(busy ? "s.uploading" : "s.start")}</Button>
        </Panel>
      </div>
      <section className="mt-8">
        <PanelTitle>{t("s.history")}</PanelTitle>
        {history.error ? <ErrorNote error={history.error} retry={history.reload} /> : !history.data ? <Loading /> : !history.data.length ? <p className="text-muted">{t("d.no_scans")}</p> : (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-6">{history.data.map((s) => (
            <li key={s.id}><Link href={`/scan?id=${s.id}`} className="group block">
              {s.thumbnail_url ? <img src={media(s.thumbnail_url)} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-field object-cover" /> : <span className="grid aspect-[4/3] place-items-center rounded-field bg-line"><Video className="size-7 text-muted" aria-hidden /></span>}
              <p className="mt-1.5 font-medium group-hover:text-emerald">{s.status !== "completed" ? t(s.status === "failed" ? "s.failed" : s.status === "queued" ? "s.queued" : "s.processing") : s.diseases.length ? s.diseases.map(labelName).join(", ") : t("d.no_disease")}</p>
              <p className="text-sm text-muted">{s.farm_name ? `${s.farm_name}, ` : ""}{fmtTime(s.captured_at, lang)}</p>
            </Link></li>))}</ul>
        )}
      </section>
    </>
  );
}
