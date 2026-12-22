"use client";
import { ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { fmtDate } from "@/lib/format";
import { cropName, tr, useI18n, type Lang } from "@/lib/i18n";
import type { Knowledge } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Panel, PanelTitle } from "./ui/misc";

const link = "text-emerald underline underline-offset-3";

export const SourceLinks = ({ items }: { items: { publisher: string; title: string; url: string }[] }) => (
  <ul className="grid gap-1 text-[15px]">{items.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer" className={link}>{s.publisher}: {s.title}<ExternalLink className="ml-1 inline size-3.5" aria-hidden /></a></li>)}</ul>
);
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section><h3 className="mb-1.5 font-semibold">{title}</h3>{children}</section>;
const List = ({ title, items }: { title: string; items: string[] }) => (items.length ? <Part title={title}><ul className="grid list-disc gap-1 pl-5">{items.map((x) => <li key={x}>{x}</li>)}</ul></Part> : null);

/** The entry in the reader's language where a translation exists, field by field; English otherwise. */
export function localize(k: Knowledge, lang: Lang): Knowledge & { translated: boolean; note?: string } {
  const x = lang === "en" ? undefined : k.translations?.[lang];
  if (!x) return { ...k, translated: false };
  return {
    ...k, translated: true, note: x.note, disease_name: x.disease_name, symptoms: x.symptoms ?? k.symptoms, transmission: x.transmission ?? k.transmission, environment: x.environment ?? k.environment,
    cultural: x.cultural ?? k.cultural, organic: x.organic ?? k.organic, prevention: x.prevention ?? k.prevention, region: x.region,
    weather_rule: k.weather_rule && { ...k.weather_rule, text: x.weather ?? k.weather_rule.text }, chemical: { ...k.chemical, text: x.chemical },
  };
}

/** The approved sprays for this disease from the Central Insecticides Board list, with the dose per litre and the wait before harvest. */
export function SprayList({ chemical: c, className }: { chemical: Knowledge["chemical"]; className?: string }) {
  const { t } = useI18n();
  const sprays = c.sprays ?? [];
  return (
    <div className={cn("grid gap-3", className)}>
      {c.note && <p className={cn(sprays.length ? "font-medium" : "font-medium text-warn")}>{tr(t, "k.spray.note.", c.note)}</p>}
      {sprays.length > 0 && (
        <ul className="grid gap-2.5">
          {sprays.map((s) => (
            <li key={s.product} className="rounded-field border border-line bg-white/60 px-3 py-2">
              <p className="font-semibold" lang="en">{s.product}</p>
              <p>{t("k.spray.dose", { n: s.per_litre, unit: tr(t, "k.spray.unit.", s.unit) })}</p>
              <p className="text-[15px] text-muted">{tr(t, "k.spray.basis.", s.basis, { amount: s.amount, water: s.water_l ?? "" })}</p>
              {s.wait_days && <p className="text-[15px] font-medium text-warn">{t("k.spray.wait", { n: s.wait_days })}</p>}
            </li>
          ))}
        </ul>
      )}
      {sprays.length > 0 && <p className="text-[15px]">{t("k.spray.safety")}</p>}
      <p className="text-[15px] text-muted">{c.text}</p>
      <a href={c.reference_url} target="_blank" rel="noopener noreferrer" className={cn(link, "inline-flex items-center gap-1 font-medium")}>{t("k.official")}<ExternalLink className="size-3.5" aria-hidden /></a>
    </div>
  );
}

/** Only text from the source-checked knowledge base, or its translation. */
export function KnowledgePanel({ k: original, possible = false }: { k: Knowledge; possible?: boolean }) {
  const { t, lang } = useI18n();
  const [english, setEnglish] = useState(false);
  const own = localize(original, lang);
  const k = english ? { ...original, translated: false } : own;
  return (
    <Panel>
      <PanelTitle sub={k.scientific_name ? <i lang="la">{k.scientific_name}</i> : undefined}>{t("k.title", { name: `${k.disease_name} (${cropName(t, k.crop)})` })}</PanelTitle>
      {possible && <p className="mb-4 font-medium text-warn">{t("k.possible_note")}</p>}
      {lang !== "en" && (
        <div lang={english ? "en" : undefined} className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[15px] text-muted">
          <p>{own.translated ? (english ? t("k.showing_english") : t("k.translated")) : t("k.english_only")}</p>
          {own.translated && <Button variant="outline" size="sm" onClick={() => setEnglish(!english)}>{t(english ? "k.show_own" : "k.show_english")}</Button>}
        </div>
      )}
      <div className="mb-5 grid gap-x-10 gap-y-5 rounded-field bg-emerald-soft/50 p-4 md:grid-cols-2">
        <Part title={t("k.what")}>
          {k.pathogen_type && <p className="mb-2">{t("k.caused_by", { type: tr(t, "k.type.", k.pathogen_type) })}</p>}
          {k.symptoms.length > 0 && <><p className="font-medium">{t("k.symptoms")}</p><ul className="grid list-disc gap-1 pl-5">{k.symptoms.map((x) => <li key={x}>{x}</li>)}</ul></>}
        </Part>
        <Part title={t("k.why")}>
          <p className="font-medium">{t("k.conditions")}</p><p className="mb-2">{k.environment}</p>
          <p className="font-medium">{t("k.spread")}</p><p>{k.transmission}</p>
        </Part>
      </div>
      <div className="grid gap-x-10 gap-y-5 md:grid-cols-2">
        <List title={t("k.manage")} items={k.cultural} />
        <List title={t("k.prevent")} items={k.prevention} />
        <List title={t("k.organic")} items={k.organic} />
        <Part title={t("k.chemical")}><SprayList chemical={k.chemical} /></Part>
        <Part title={t("c.sources")}><SourceLinks items={k.sources} /><p className="mt-2 text-sm text-muted">{t("k.reviewed", { date: fmtDate(k.reviewed_on, lang) })}</p></Part>
      </div>
    </Panel>
  );
}
