"use client";
import { CircleAlert, Info, LoaderCircle, TriangleAlert } from "lucide-react";
import { Dialog as D, Tabs as Tb } from "radix-ui";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import type { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export const Panel = ({ className, ...p }: ComponentProps<"section">) => <section className={cn("rounded-field border border-line bg-paper p-4 sm:p-5", className)} {...p} />;

export function PanelTitle({ children, action, sub }: { children: ReactNode; action?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div><h2 className="text-xl leading-tight font-semibold">{children}</h2>{sub && <p className="mt-1 max-w-prose text-[15px] text-muted">{sub}</p>}</div>
      {action}
    </div>
  );
}

export function PageHead({ title, children, intro }: { title: string; children?: ReactNode; intro?: string }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div><h1 className="text-3xl leading-tight font-semibold sm:text-4xl">{title}</h1>{intro && <p className="mt-1.5 max-w-prose text-muted">{intro}</p>}</div>
      {children && <div className="flex flex-wrap items-end gap-2">{children}</div>}
    </header>
  );
}

const TONE = { info: ["bg-info-soft text-ink", Info], warn: ["bg-warn-soft text-warn", TriangleAlert], error: ["bg-danger-soft text-danger", CircleAlert], ok: ["bg-emerald-soft text-forest", Info] } as const;
export function Notice({ tone = "info", title, children, action, className }: { tone?: keyof typeof TONE; title?: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  const [c, Icon] = TONE[tone];
  return (
    <div role={tone === "error" ? "alert" : undefined} className={cn("flex items-start gap-3 rounded-field px-4 py-3", c, className)}>
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{title && <p className="font-semibold">{title}</p>}{children && <div className="max-w-prose text-[15px]">{children}</div>}{action && <div className="mt-2">{action}</div>}</div>
    </div>
  );
}

export function errorText(t: ReturnType<typeof useI18n>["t"], e: ApiError) {
  return e.code === "offline" ? t("err.offline") : e.code === "rate_limited" ? t("err.rate") : e.message || t("err.unknown");
}
export function ErrorNote({ error, retry, className }: { error: ApiError; retry?: () => void; className?: string }) {
  const { t } = useI18n();
  const setup = error.code === "not_configured" || error.code === "model_not_configured";
  return <Notice className={className} tone={setup ? "warn" : "error"} title={setup ? t("cfg.title") : undefined} action={retry && !setup && <Button size="sm" variant="outline" onClick={retry}>{t("c.retry")}</Button>}>{errorText(t, error)}</Notice>;
}

export function Loading({ label, className }: { label?: string; className?: string }) {
  const { t } = useI18n();
  return <p role="status" className={cn("flex items-center gap-2.5 py-6 text-muted", className)}><LoaderCircle className="size-5 animate-spin" aria-hidden />{label ?? t("c.loading")}</p>;
}

export function Modal({ open, onOpenChange, title, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode; wide?: boolean }) {
  const { t } = useI18n();
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-forest-deep/60" />
        <D.Content aria-describedby={undefined} className={cn("fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] overflow-y-auto rounded-t-lg bg-paper p-5 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(92vw,34rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-field", wide && "sm:w-[min(94vw,60rem)]")}>
          <div className="mb-4 flex items-start justify-between gap-4"><D.Title className="text-xl font-semibold">{title}</D.Title><D.Close asChild><Button variant="ghost" size="icon" className="-mt-2 -mr-2" aria-label={t("c.close")}><X aria-hidden /></Button></D.Close></div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export const Tabs = Tb.Root, TabPanel = Tb.Content;
export const TabList = ({ className, ...p }: ComponentProps<typeof Tb.List>) => <Tb.List className={cn("mb-4 flex gap-1 overflow-x-auto border-b border-line", className)} {...p} />;
export const Tab = (p: ComponentProps<typeof Tb.Trigger>) => <Tb.Trigger className="min-h-11 shrink-0 border-b-[3px] border-transparent px-3 font-medium text-muted hover:text-ink data-[state=active]:border-emerald data-[state=active]:text-forest" {...p} />;

/** A row of choices where exactly one is active. */
export function Segmented<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { id: T; label: ReactNode; disabled?: boolean; title?: string }[]; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex flex-wrap gap-1 rounded-field border border-line bg-ivory p-1", className)}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={o.disabled} title={o.title} onClick={() => onChange(o.id)}
          className={cn("min-h-9 rounded-[3px] px-3 text-[15px] font-medium text-muted hover:text-ink disabled:opacity-40", value === o.id && "bg-forest text-ivory hover:text-ivory")}>{o.label}</button>
      ))}
    </div>
  );
}

export function Ramp({ lo, hi, range }: { lo: string; hi: string; range?: [number, number] }) {
  return <div className="text-sm text-muted"><div className="ramp h-2.5 rounded-[2px]" aria-hidden /><div className="tabular mt-1 flex justify-between"><span>{lo}{range && ` ${range[0]}`}</span><span>{hi}{range && ` ${range[1]}`}</span></div></div>;
}
