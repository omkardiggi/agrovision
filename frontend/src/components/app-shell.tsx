"use client";
import { Bell, BellRing, ChartNoAxesCombined, CircleUserRound, Languages, LayoutDashboard, LogOut, PanelLeftClose, PanelLeftOpen, ScanLine, ShieldAlert, Sprout, Store } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DropdownMenu as M } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, useApi } from "@/lib/api";
import { FarmProvider, useFarm } from "@/lib/farm";
import { fmtDate, fmtTime } from "@/lib/format";
import { cropName, LANGS, tr, useI18n, type Lang, type T } from "@/lib/i18n";
import type { Key } from "@/lib/i18n/en";
import { signOut } from "@/lib/session";
import type { AadhaarCard, AadhaarStatus, Note } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AadhaarCheck } from "./aadhaar";
import { Logo } from "./brand";
import { Button } from "./ui/button";
import { Notice, Panel } from "./ui/misc";

const NAV: { href: string; key: Key; icon: typeof Bell }[] = [
  { href: "/dashboard", key: "nav.dashboard", icon: LayoutDashboard },
  { href: "/scan", key: "nav.scan", icon: ScanLine },
  { href: "/risk", key: "nav.risk", icon: ShieldAlert },
  { href: "/finance", key: "nav.finance", icon: ChartNoAxesCombined },
  { href: "/sell", key: "nav.sell", icon: Store },
  { href: "/farm", key: "nav.farm", icon: Sprout },
];
const menu = "z-50 min-w-56 rounded-field border border-line bg-paper p-1.5 shadow-lg shadow-forest-deep/15";
const item = "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[3px] px-3 outline-none data-highlighted:bg-emerald-soft";

export const labelName = (l: string) => { const s = l.split("__").pop()!.replace(/_/g, " "); return s[0].toUpperCase() + s.slice(1); };
export function noteText(t: T, n: Note, lang: Lang = "en") {
  const p = n.params as Record<string, string | number> & { labels?: string[] };
  const v: Record<string, string | number> = { ...p, labels: (p.labels ?? []).map(labelName).join(", ") };
  // weather and disease alerts carry the disease name in every language, a crop code and ISO dates
  if (p.disease_en) v.disease = p[`disease_${lang}`] ?? p.disease_en;
  if (typeof p.crop === "string") v.crop = cropName(t, p.crop);
  for (const k of ["date", "found_on"]) if (typeof p[k] === "string") v[k] = fmtDate(String(p[k]), lang, { day: "numeric", month: "short" });
  return tr(t, "n.", n.kind, v);
}

/** Alerts also pop up on the phone or computer while the website is open, once the farmer allows it. */
function DeviceAlerts({ items }: { items: Note[] | undefined }) {
  const { t, lang } = useI18n();
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");
  const shown = useRef<Set<string> | null>(null);
  useEffect(() => setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission), []);
  useEffect(() => {
    if (!items) return;
    if (shown.current === null) { shown.current = new Set(items.map((x) => x.id)); return; } // what was there on opening is not news
    for (const x of items) {
      if (shown.current.has(x.id) || x.read_at) continue;
      shown.current.add(x.id);
      if (perm === "granted") new Notification("AgroVision", { body: noteText(t, x, lang), tag: x.id, icon: "/icon.svg" }).onclick = () => { window.focus(); location.href = x.link ?? "/dashboard"; };
    }
  }, [items, perm, t, lang]);
  if (perm === "unsupported") return null;
  if (perm === "granted") return <p className={cn(item, "cursor-default text-sm text-muted")}>{t("n.device_enabled")}</p>;
  if (perm === "denied") return <p className={cn(item, "cursor-default text-sm text-muted")}>{t("n.device_blocked")}</p>;
  return <M.Item onSelect={(e) => { e.preventDefault(); void Notification.requestPermission().then(setPerm); }} className={cn(item, "font-medium text-emerald")}><BellRing className="size-5" aria-hidden />{t("n.device_on")}</M.Item>;
}

export function LanguageMenu({ light }: { light?: boolean }) {
  const { lang, setLang, t } = useI18n();
  return (
    <M.Root>
      <M.Trigger asChild><button aria-label={t("nav.language")} className={cn("flex min-h-11 items-center gap-2 rounded-field px-2.5 font-medium", light ? "text-ivory hover:bg-ivory/15" : "text-forest hover:bg-emerald-soft")}><Languages className="size-5" aria-hidden /><span className="max-sm:sr-only">{LANGS.find((l) => l.id === lang)?.name}</span></button></M.Trigger>
      <M.Portal><M.Content align="end" sideOffset={6} className={menu}><M.RadioGroup value={lang} onValueChange={(v) => setLang(v as typeof lang)}>{LANGS.map((l) => <M.RadioItem key={l.id} value={l.id} lang={l.id} className={cn(item, "data-[state=checked]:font-semibold data-[state=checked]:text-emerald")}>{l.name}</M.RadioItem>)}</M.RadioGroup></M.Content></M.Portal>
    </M.Root>
  );
}

function Notifications() {
  const { t, lang } = useI18n();
  const path = usePathname();
  const { data, reload, set } = useApi<{ items: Note[]; unread: number }>("/notifications?limit=15");
  useEffect(() => { void reload(); }, [path, reload]);
  useEffect(() => { const i = setInterval(() => { if (!document.hidden) void reload(); }, 60_000); return () => clearInterval(i); }, [reload]);
  const n = data?.unread ?? 0;
  const readAll = async () => { await api("/notifications/read", { method: "POST" }); if (data) set({ unread: 0, items: data.items.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })) }); };
  return (
    <M.Root>
      <M.Trigger asChild><button aria-label={n ? `${t("nav.notifications")} (${n})` : t("nav.notifications")} className="relative grid size-11 place-items-center rounded-field text-forest hover:bg-emerald-soft"><Bell className="size-5" aria-hidden />{n > 0 && <span className="tabular absolute top-1 right-1 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-xs font-semibold text-white">{n}</span>}</button></M.Trigger>
      <M.Portal><M.Content align="end" sideOffset={6} className={cn(menu, "max-h-[70dvh] w-[min(24rem,92vw)] overflow-y-auto")}>
        {!data?.items.length && <p className="px-3 py-4 text-muted">{t("n.empty")}</p>}
        {data?.items.map((x) => <M.Item key={x.id} asChild><Link href={x.link ?? "/dashboard"} className={cn(item, "items-start py-2")}><span aria-hidden className={cn("mt-2 size-2 shrink-0 rounded-full", x.read_at ? "bg-transparent" : "bg-emerald")} /><span>{noteText(t, x, lang)}<span className="block text-sm text-muted">{fmtTime(x.created_at, lang)}</span></span></Link></M.Item>)}
        {n > 0 && <M.Item onSelect={readAll} className={cn(item, "mt-1 border-t border-line font-medium text-emerald")}>{t("n.read_all")}</M.Item>}
        <div className="mt-1 border-t border-line pt-1"><DeviceAlerts items={data?.items} /></div>
      </M.Content></M.Portal>
    </M.Root>
  );
}

function AccountMenu() {
  const { t } = useI18n();
  const { profile } = useFarm();
  const out = () => signOut();
  return (
    <M.Root>
      <M.Trigger asChild><button aria-label={t("nav.account")} className="flex min-h-11 items-center gap-2 rounded-field px-2.5 font-medium text-forest hover:bg-emerald-soft"><CircleUserRound className="size-5" aria-hidden /><span className="max-w-40 truncate max-md:sr-only">{profile?.full_name || t("nav.account")}</span></button></M.Trigger>
      <M.Portal><M.Content align="end" sideOffset={6} className={menu}>
        <M.Item asChild><Link href="/account" className={item}><CircleUserRound className="size-5" aria-hidden />{t("nav.account")}</Link></M.Item>
        <M.Item onSelect={out} className={item}><LogOut className="size-5" aria-hidden />{t("nav.logout")}</M.Item>
      </M.Content></M.Portal>
    </M.Root>
  );
}

/** Accounts made before the Aadhaar check existed link one before going on. */
function AadhaarGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { profile, setProfile } = useFarm();
  const [error, setError] = useState<string | null>(null);
  if (!profile?.aadhaar || profile.aadhaar.verified) return <>{children}</>;
  const link = async (c: AadhaarCard) => {
    try { setProfile({ ...profile, aadhaar: await api<AadhaarStatus>("/auth/aadhaar/link", { method: "POST", json: { aadhaar_token: c.aadhaar_token } }) }); }
    catch (x) { setError(x instanceof ApiError && x.code.startsWith("aadhaar") ? tr(t, "ad.err.", x.code) : String((x as Error).message)); }
  };
  return (
    <div className="mx-auto max-w-md">
      <h1 className="mb-2 text-3xl font-semibold">{t("ad.title")}</h1>
      <p className="mb-5 text-muted">{t("ad.gate")}</p>
      {error && <Notice tone="error" className="mb-4">{error}</Notice>}
      <Panel><AadhaarCheck done={link} /></Panel>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  const still = useReducedMotion();
  const [slim, setSlim] = useState(false);
  useEffect(() => setSlim(localStorage.getItem("slim") === "1"), []);
  const toggle = () => setSlim((s) => { localStorage.setItem("slim", s ? "0" : "1"); return !s; });
  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only z-[60] rounded-field bg-forest px-4 py-2 text-ivory focus:not-sr-only focus:fixed focus:top-2 focus:left-2">{t("nav.skip")}</a>
      <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col bg-forest text-ivory transition-[width] lg:flex", slim ? "w-[4.5rem]" : "w-72")}>
        <Link href="/dashboard" aria-label="AgroVision AI" className={cn("flex h-16 items-center overflow-hidden whitespace-nowrap", slim ? "px-[1.35rem]" : "px-5")}><Logo light className={slim ? "w-7 overflow-hidden" : ""} /></Link>
        <nav aria-label={t("nav.main")} className="mt-3 grid gap-1 px-3">
          {NAV.map(({ href, key, icon: I }) => {
            const on = path.startsWith(href);
            return <Link key={href} href={href} aria-current={on ? "page" : undefined} title={slim ? t(key) : undefined} className={cn("flex min-h-12 items-center gap-3 overflow-hidden rounded-field px-3 font-medium whitespace-nowrap text-ivory/80 hover:bg-ivory/10 hover:text-ivory focus-visible:outline-leaf", on && "bg-ivory text-forest-deep hover:bg-ivory hover:text-forest-deep")}><I className="size-6 shrink-0" aria-hidden /><span className={slim ? "sr-only" : ""}>{t(key)}</span></Link>;
          })}
        </nav>
        <button onClick={toggle} className="mt-auto mb-4 flex min-h-12 items-center gap-3 px-6 text-ivory/75 hover:text-ivory focus-visible:outline-leaf" aria-expanded={!slim}>{slim ? <PanelLeftOpen className="size-6" aria-hidden /> : <PanelLeftClose className="size-6" aria-hidden />}<span className={slim ? "sr-only" : ""}>{t(slim ? "nav.expand" : "nav.collapse")}</span></button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-2 border-b border-line bg-ivory/95 px-3 backdrop-blur-sm sm:px-6 lg:h-16 lg:justify-end">
          <Link href="/dashboard" className="lg:hidden" aria-label="AgroVision AI"><Logo className="max-[420px]:w-7 max-[420px]:overflow-hidden max-[420px]:whitespace-nowrap" /></Link>
          <div className="flex items-center"><Notifications /><LanguageMenu /><AccountMenu /></div>
        </header>
        <motion.main id="main" tabIndex={-1} key={path} initial={still ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} className="mx-auto w-full max-w-[86rem] flex-1 px-4 pt-5 pb-28 outline-none sm:px-6 lg:pb-10"><AadhaarGate>{children}</AadhaarGate></motion.main>
      </div>
      <nav aria-label={t("nav.main")} className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-7 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
        {NAV.map(({ href, key, icon: I }) => {
          const on = path.startsWith(href);
          return <Link key={href} href={href} aria-current={on ? "page" : undefined} className={cn("flex min-h-16 min-w-0 flex-col items-center justify-start gap-1 px-0.5 pt-2 text-center text-[10.5px] leading-[1.15] font-medium tracking-tight text-muted", on && "bg-emerald-soft text-forest")}><I className="size-6 shrink-0" aria-hidden /><span className="line-clamp-2">{t(key)}</span></Link>;
        })}
      </nav>
    </div>
  );
}

export const AppShell = ({ children }: { children: ReactNode }) => <FarmProvider><Shell>{children}</Shell></FarmProvider>;

export function FarmPicker() {
  const { t } = useI18n();
  const { farms, farm, select } = useFarm();
  if (!farms.data || farms.data.length < 2) return farm ? <p className="text-lg font-medium text-muted">{farm.name}</p> : null;
  return <label className="flex items-center gap-2"><span className="text-[15px] font-medium text-muted">{t("c.farm")}</span><select className="min-h-11 max-w-56 rounded-field border border-ink/30 bg-paper px-3" value={farm?.id} onChange={(e) => select(e.target.value)}>{farms.data.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>;
}

/** Shown on every farm page until the first farm exists. */
export function NeedsFarm() {
  const { t } = useI18n();
  const steps = [["d.step1", "d.step1_text"], ["d.step2", "d.step2_text"], ["d.step3", "d.step3_text"]] as const;
  return (
    <section className="overflow-hidden rounded-field bg-forest text-ivory">
      <div className="grid gap-8 p-6 sm:p-10 lg:grid-cols-[1fr_1.2fr]">
        <div><h2 className="text-3xl font-semibold">{t("d.start")}</h2><p className="mt-3 max-w-prose text-ivory/85">{t("d.start_text")}</p><Button asChild variant="light" size="lg" className="mt-6"><Link href="/farm?new=1">{t("fm.new")}</Link></Button><p className="mt-4"><Link className="underline underline-offset-4" href="/scan">{t("l.scan_now")}</Link></p></div>
        <ol className="grid gap-5">{steps.map(([a, b], i) => <li key={a} className="flex gap-4"><span aria-hidden className="tabular grid size-9 shrink-0 place-items-center rounded-field bg-leaf text-lg font-semibold text-forest-deep">{i + 1}</span><div><h3 className="text-lg font-semibold">{t(a)}</h3><p className="text-ivory/80">{t(b)}</p></div></li>)}</ol>
      </div>
    </section>
  );
}
