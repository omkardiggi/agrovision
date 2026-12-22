"use client";
import { ChevronDown, Clock, Languages, ShieldCheck } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { LanguageMenu } from "@/components/app-shell";
import { Logo } from "@/components/brand";
import { LeafDemo } from "@/components/landing/leaf";
import { HowSteps, ResultParts, ScanDemo } from "@/components/landing/scan-flow";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/misc";
import { useApi } from "@/lib/api";
import { money, num } from "@/lib/format";
import { cropName, useI18n } from "@/lib/i18n";
import { signedIn as hasSession } from "@/lib/session";
import type { Supported } from "@/lib/types";
import { cn } from "@/lib/utils";

const wrap = "mx-auto w-full max-w-[86rem] px-5 sm:px-8";
const h2 = "max-w-[20ch] text-[clamp(2rem,4.4vw,3.6rem)] leading-[1.04] font-semibold";

function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const still = useReducedMotion();
  return <motion.div className={className} initial={still ? false : { opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -12% 0px" }} transition={{ duration: 0.55, ease: [0.2, 0.7, 0.2, 1] }}>{children}</motion.div>;
}

export default function Landing() {
  const { t } = useI18n();
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(hasSession()), []);
  const nav = [["#how", "l.nav.how"], ["#results", "l.nav.results"], ["#scan", "l.nav.scan"], ["#crops", "l.nav.crops"], ["#faq", "l.nav.faq"]] as const;
  return (
    <div className="overflow-x-clip">
      <a href="#main" className="sr-only z-[60] rounded-field bg-forest px-4 py-2 text-ivory focus:not-sr-only focus:fixed focus:top-2 focus:left-2">{t("nav.skip")}</a>
      <header className="absolute inset-x-0 top-0 z-40 bg-linear-to-b from-forest-deep/85 to-transparent pb-6 text-ivory">
        <div className={cn(wrap, "flex h-18 items-center justify-between gap-4")}>
          <Logo light className="max-[400px]:w-7 max-[400px]:overflow-hidden max-[400px]:whitespace-nowrap" />
          <nav aria-label={t("nav.main")} className="hidden gap-7 font-medium lg:flex">{nav.map(([h, k]) => <a key={h} href={h} className="underline-offset-8 hover:underline">{t(k)}</a>)}</nav>
          <div className="flex items-center gap-1"><LanguageMenu light /><Button asChild variant="light"><Link href={signedIn ? "/dashboard" : "/login"}>{t(signedIn ? "l.open" : "auth.login")}</Link></Button></div>
        </div>
      </header>
      <main id="main">
        <Hero signedIn={signedIn} />
        <How />
        <Results />
        <Detection />
        <Money />
        <Crops />
        <Faq />
        <section className="bg-forest text-ivory"><div className={cn(wrap, "flex flex-wrap items-center justify-between gap-6 py-16 sm:py-20")}><h2 className={h2}>{t("l.end.title")}</h2><Button asChild variant="light" size="lg"><Link href={signedIn ? "/dashboard" : "/register"}>{t(signedIn ? "l.open" : "l.start")}</Link></Button></div></section>
      </main>
      <footer className="bg-forest-deep text-ivory/80"><div className={cn(wrap, "grid gap-6 py-10 md:grid-cols-[auto_1fr] md:gap-16")}><Logo light className="text-ivory" /><div className="grid gap-2 text-[15px]"><p>{t("l.foot.note")}</p><p>{t("l.foot.data")}</p></div></div></footer>
    </div>
  );
}

const DEMO = ["tomato__early_blight", "tomato__septoria_leaf_spot"] as const;
const DEMO_NAME = { tomato__early_blight: "Early blight", tomato__septoria_leaf_spot: "Septoria leaf spot" };
function Detection() {
  const { t } = useI18n();
  const [a, setA] = useState<(typeof DEMO)[number]>(DEMO[0]);
  const [b, setB] = useState<(typeof DEMO)[number]>(DEMO[1]);
  const same = a === b, options = DEMO.map((id) => ({ id, label: DEMO_NAME[id] }));
  return (
    <section id="scan" className="scroll-mt-6 bg-paper py-20 sm:py-28"><div className={wrap}>
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-2">
        <Reveal><h2 className={h2}>{t("l.ai.title")}</h2><p className="mt-5 max-w-[48ch] text-xl">{t("l.ai.text")}</p></Reveal>
        <Reveal className="grid content-center gap-4">
          <p className="text-muted">{t("l.ai.try")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><p className="mb-1.5 font-medium">{t("l.ai.a")}</p><Segmented label={t("l.ai.a")} value={a} onChange={setA} options={options} className="w-fit" /></div>
            <div><p className="mb-1.5 font-medium">{t("l.ai.b")}</p><Segmented label={t("l.ai.b")} value={b} onChange={setB} options={options} className="w-fit" /></div>
          </div>
          <div aria-live="polite" className={cn("rounded-field p-5 transition-colors", same ? "bg-emerald-soft text-forest" : "bg-warn-soft text-warn")}><p className="text-[15px]">{t("l.ai.result")}</p><p className="text-2xl font-semibold">{same ? DEMO_NAME[a] : `${DEMO_NAME[a]} / ${DEMO_NAME[b]}`}</p><p>{same ? t("s.r.agreed") : t("l.ai.differ")}</p></div>
        </Reveal>
      </div>
      <div className="mt-20 grid gap-x-16 gap-y-8 lg:grid-cols-[1fr_1.6fr] lg:items-center">
        <Reveal><h3 className="max-w-[18ch] text-3xl leading-tight font-semibold sm:text-4xl">{t("l.sev.title")}</h3><p className="mt-4 max-w-[44ch] text-lg">{t("l.sev.text")}</p></Reveal>
        <Reveal><LeafDemo /></Reveal>
      </div>
    </div></section>
  );
}

function Hero({ signedIn }: { signedIn: boolean }) {
  const { t } = useI18n();
  return (
    <section className="relative isolate overflow-hidden bg-forest-deep text-ivory">
      <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_20%_10%,#1f7a45_0%,transparent_55%),radial-gradient(ellipse_at_85%_80%,#12805c_0%,transparent_50%)]" />
      <div aria-hidden className="absolute inset-0 -z-10 opacity-[0.07] [background:repeating-linear-gradient(135deg,#fff_0_1px,transparent_1px_22px)]" />
      <div className={cn(wrap, "grid min-h-[94svh] items-center gap-x-12 gap-y-12 pt-28 pb-16 lg:grid-cols-[1.15fr_1fr]")}>
        <Reveal>
          <p className="inline-flex items-center gap-2 rounded-full border border-leaf/40 bg-leaf/10 px-3 py-1 text-sm font-medium text-leaf">{t("l.hero.kicker")}</p>
          <h1 className="mt-5 max-w-[16ch] text-[clamp(2.6rem,6.4vw,5.4rem)] leading-[0.98] font-semibold">{t("l.h1")}</h1>
          <p className="mt-5 max-w-[48ch] text-lg text-ivory/90 sm:text-xl">{t("l.sub")}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button asChild variant="light" size="lg"><Link href={signedIn ? "/scan" : "/register"}>{t(signedIn ? "l.scan_now" : "l.start")}</Link></Button>
            <Button asChild size="lg" variant="ghost" className="border border-ivory/60 text-ivory hover:bg-ivory/15"><a href="#how">{t("l.see")}</a></Button>
          </div>
          <ul className="mt-9 flex flex-wrap gap-x-6 gap-y-3 text-[15px] text-ivory/85">
            {([[Clock, "l.hero.chip1"], [Languages, "l.hero.chip2"], [ShieldCheck, "l.hero.chip3"]] as const).map(([I, k]) => <li key={k} className="flex items-center gap-2"><I className="size-5 text-leaf" aria-hidden />{t(k)}</li>)}
          </ul>
        </Reveal>
        <ScanDemo />
      </div>
    </section>
  );
}

function How() {
  const { t } = useI18n();
  return (
    <section id="how" className="scroll-mt-6 bg-linear-to-b from-forest to-forest-deep py-20 text-ivory sm:py-28"><div className={wrap}>
      <Reveal><h2 className={h2}>{t("l.how.title")}</h2><p className="mt-4 max-w-[52ch] text-xl text-ivory/85">{t("l.how.sub")}</p></Reveal>
      <div className="mt-12"><HowSteps /></div>
    </div></section>
  );
}

function Results() {
  const { t } = useI18n();
  return (
    <section id="results" className={cn(wrap, "scroll-mt-6 py-20 sm:py-28")}>
      <Reveal><h2 className={h2}>{t("l.get.title")}</h2><p className="mt-4 max-w-[56ch] text-xl text-muted">{t("l.get.sub")}</p></Reveal>
      <div className="mt-10"><ResultParts /></div>
    </section>
  );
}

function Money() {
  const { t, lang } = useI18n();
  const [v, setV] = useState({ yield: 25000, price: 12, loss: 30, cost: 18000 });
  const full = v.yield * v.price, treated = full * (1 - (v.loss / 100) * 0.2) - v.cost, not = full * (1 - v.loss / 100), gain = treated - not;
  const row = (k: keyof typeof v, label: string, min: number, max: number, step: number, unit = "") => <label key={k} className="grid gap-1"><span className="flex justify-between gap-4"><span>{label}</span><b className="tabular">{num(v[k], lang)}{unit}</b></span><input type="range" min={min} max={max} step={step} value={v[k]} onChange={(e) => setV({ ...v, [k]: +e.target.value })} className="w-full accent-emerald" /></label>;
  const bar = (label: string, n: number, c: string) => <div><p className="flex justify-between gap-4"><span>{label}</span><b className="tabular">{money(n, lang)}</b></p><div aria-hidden className={cn("mt-1 h-5 rounded-r-[4px]", c)} style={{ width: `${Math.max(1, (Math.max(0, n) / full) * 100)}%` }} /></div>;
  return (
    <section className="bg-emerald-soft py-20 sm:py-28"><div className={wrap}>
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[1fr_1.3fr]">
        <Reveal><h2 className={h2}>{t("l.money.title")}</h2><p className="mt-5 max-w-[42ch] text-xl">{t("l.money.text")}</p></Reveal>
        <Reveal className="grid gap-8 rounded-field bg-paper p-5 sm:grid-cols-2 sm:p-8">
          <div className="grid content-start gap-5">{row("yield", t("l.money.yield"), 1000, 60000, 500)}{row("price", t("l.money.price"), 2, 100, 1)}{row("loss", t("l.money.loss"), 0, 90, 5, "%")}{row("cost", t("l.money.cost"), 0, 100000, 1000)}</div>
          <div className="grid content-start gap-5">{bar(t("l.money.with"), treated, "bg-data-1")}{bar(t("l.money.without"), not, "bg-data-2")}<p aria-live="polite" className={cn("text-2xl leading-snug font-semibold", gain < 0 && "text-danger")}>{t(gain >= 0 ? "l.money.yes" : "l.money.no", { n: money(Math.abs(gain), lang) })}</p><p className="text-sm text-muted">{t("l.money.note")}</p></div>
        </Reveal>
      </div>
      <Reveal className="mt-16 grid gap-x-16 gap-y-3 border-t border-forest/25 pt-10 lg:grid-cols-[1fr_1.3fr]"><h3 className="text-3xl font-semibold">{t("l.prev.title")}</h3><p className="max-w-[60ch] text-lg">{t("l.prev.text")}</p></Reveal>
    </div></section>
  );
}

function Crops() {
  const { t } = useI18n();
  const { data, error } = useApi<Supported>("/supported", { auth: false });
  return (
    <section id="crops" className={cn(wrap, "scroll-mt-6 py-20 sm:py-28")}>
      <Reveal><h2 className={h2}>{t("l.crops.title")}</h2><p className="mt-4 max-w-[60ch] text-lg text-muted">{t(error ? "l.crops.offline" : data && !data.configured ? "l.crops.none" : "l.crops.text")}</p></Reveal>
      {data?.configured && <dl className="mt-10 columns-1 gap-12 sm:columns-2 lg:columns-3">{data.crops.map((c) => <div key={c.crop} className="mb-6 break-inside-avoid border-t border-forest/25 pt-3"><dt className="text-xl font-semibold">{cropName(t, c.crop)}</dt><dd className="text-muted">{[...c.classes.filter((x) => !x.healthy).map((x) => x.name), ...(c.classes.some((x) => x.healthy) ? [t("l.crops.healthy")] : [])].join(", ")}</dd></div>)}</dl>}
    </section>
  );
}

function Faq() {
  const { t } = useI18n();
  return (
    <section id="faq" className="scroll-mt-6 bg-paper py-20 sm:py-28"><div className={cn(wrap, "grid gap-x-16 gap-y-8 lg:grid-cols-[1fr_1.5fr]")}>
      <h2 className={h2}>{t("l.faq.title")}</h2>
      <div className="border-t border-forest/30">{([1, 2, 3, 4, 5] as const).map((n) => <details key={n} className="group border-b border-forest/30"><summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-xl font-medium [&::-webkit-details-marker]:hidden">{t(`l.faq.${n}`)}<ChevronDown className="size-6 shrink-0 text-emerald transition-transform group-open:rotate-180" aria-hidden /></summary><p className="max-w-[62ch] pb-6 text-lg">{t(`l.faq.${n}a`)}</p></details>)}</div>
    </div></section>
  );
}
