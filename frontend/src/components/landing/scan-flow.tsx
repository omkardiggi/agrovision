"use client";
import { ArrowRight, Bug, Camera, CheckCircle2, CloudRain, IndianRupee, ScanLine, Sprout, Store, Timer, TrendingUp, Wheat } from "lucide-react";
import type React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** A real scan: the AgroVision models on a field photo of potato late blight (Howard F. Schwartz, Colorado State University,
 * Bugwood.org, CC BY 3.0 US). Box, mask and scores are the pipeline's own output for this photo (22 Dec 2026), not drawn. */
export const DEMO = {
  photo: "/demo/late-blight-field.webp", mask: "/demo/late-blight-mask.png", aspect: 1.5934,
  box: [0.2043, 0.2506, 0.653, 0.7617], match: 93, severity: 4.7,
} as const;
const [BX0, BY0, BX1, BY1] = DEMO.box;
const CENTRE_X = (BX0 + BX1) / 2;

/** The photo at full height, moved sideways so that the found leaf sits in the middle of a portrait screen. Children are placed in photo coordinates. */
function PhotoStage({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("absolute top-0 left-1/2 h-full", className)} style={{ aspectRatio: String(DEMO.aspect), transform: `translateX(-${CENTRE_X * 100}%)` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={DEMO.photo} alt="" className="absolute inset-0 size-full select-none" draggable={false} />
      {children}
    </div>
  );
}

/** Corner brackets like a camera's focus frame or the scanner's box, in percentages of the photo. */
function Brackets({ x0, y0, x1, y1, color = "#fbbf24", size = 7 }: { x0: number; y0: number; x1: number; y1: number; color?: string; size?: number }) {
  const c = `${size}%`;
  return (
    <div className="absolute" style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` }}>
      {[["top-0 left-0", "border-t-[3px] border-l-[3px] rounded-tl-md"], ["top-0 right-0", "border-t-[3px] border-r-[3px] rounded-tr-md"], ["bottom-0 left-0", "border-b-[3px] border-l-[3px] rounded-bl-md"], ["bottom-0 right-0", "border-b-[3px] border-r-[3px] rounded-br-md"]].map(([pos, b]) => (
        <span key={pos} className={cn("absolute", pos, b)} style={{ width: c, height: `calc(${c} * ${DEMO.aspect})`, borderColor: color, filter: "drop-shadow(0 0 3px rgb(0 0 0 / 0.6))" }} />
      ))}
    </div>
  );
}

const STAGES = ["photo", "scan", "result"] as const;
type Stage = (typeof STAGES)[number];
const TIMES: Record<Stage, number> = { photo: 2400, scan: 3400, result: 4800 };

/** Photo -> scanner -> results, played in a loop. With reduced motion the finished result stays on screen. */
function useStage(): [Stage, (s: Stage) => void] {
  const still = useReducedMotion();
  const [s, setS] = useState<Stage>(still ? "result" : "photo");
  useEffect(() => {
    if (still) { setS("result"); return; }
    const id = setTimeout(() => setS(STAGES[(STAGES.indexOf(s) + 1) % STAGES.length]), TIMES[s]);
    return () => clearTimeout(id);
  }, [s, still]);
  return [s, setS];
}

/** The damaged tissue the segmentation model found, uncovered behind the scan line. */
function Mask({ sweep }: { sweep: boolean }) {
  return (
    <motion.img
      src={DEMO.mask} alt="" draggable={false} className="absolute inset-0 size-full mix-blend-screen select-none"
      initial={sweep ? { clipPath: "inset(0 0 100% 0)", opacity: 0.85 } : false} animate={{ clipPath: "inset(0 0 0% 0)", opacity: [0.85, 0.55, 0.85] }}
      transition={{ clipPath: { duration: 1.7, ease: "easeInOut" }, opacity: { duration: 2, repeat: Infinity, delay: 1.7 } }}
    />
  );
}

/** The phone in the hero: a real photo goes through the real scanner and comes out as its result card. */
export function ScanDemo() {
  const { t } = useI18n();
  const [stage, setStage] = useStage();
  const step = STAGES.indexOf(stage);
  return (
    <figure className="relative mx-auto w-full max-w-[24rem]" aria-label={t("l.demo.note")}>
      <div aria-hidden className="absolute -inset-6 -z-10 rounded-[3rem] bg-leaf/25 blur-3xl" />
      <div className="overflow-hidden rounded-[2.2rem] border-[10px] border-forest-deep bg-black shadow-2xl shadow-black/40">
        <ol className="flex items-center justify-between gap-1 bg-forest-deep px-4 pt-1 pb-3 text-xs font-semibold text-ivory/60">
          {STAGES.map((x, i) => (
            <li key={x} className="flex items-center gap-1">
              <button type="button" onClick={() => setStage(x)} className={cn("rounded-full px-2.5 py-1 transition-colors", i === step ? "bg-leaf text-forest-deep" : i < step ? "text-leaf" : "")}>{i + 1}. {t(`l.demo.${x}`)}</button>
              {i < 2 && <ArrowRight className="size-3.5" />}
            </li>))}
        </ol>
        <div className="relative aspect-[4/5] overflow-hidden bg-black">
          <motion.div className="absolute inset-0" animate={{ y: stage === "result" ? "-17%" : 0 }} transition={{ duration: 0.6, ease: "easeOut" }}>
            <motion.div key={stage === "photo" ? "focus" : "fixed"} className="absolute inset-0" initial={stage === "photo" ? { scale: 1.12, filter: "blur(6px)" } : false}
              animate={{ scale: 1, filter: "blur(0px)" }} transition={{ duration: 0.9, ease: "easeOut" }}>
              <PhotoStage>
                {stage !== "photo" && <Mask sweep={stage === "scan"} />}
                {stage === "photo" && <motion.div initial={{ opacity: 0, scale: 1.25 }} animate={{ opacity: [0, 1, 1, 0.9], scale: [1.25, 1, 1, 1] }} transition={{ duration: 1.2, times: [0, 0.5, 0.8, 1] }} className="absolute inset-0"><Brackets x0={BX0 + 0.04} y0={BY0 + 0.04} x1={BX1 - 0.04} y1={BY1 - 0.04} color="#ffffff" /></motion.div>}
                {stage !== "photo" && (
                  <motion.div initial={stage === "scan" ? { opacity: 0, scale: 1.08 } : false} animate={{ opacity: 1, scale: 1 }} transition={{ delay: stage === "scan" ? 1.75 : 0, duration: 0.35 }} className="absolute inset-0">
                    <Brackets x0={BX0} y0={BY0} x1={BX1} y1={BY1} />
                    <span className="absolute rounded-md bg-[#fbbf24] px-1.5 py-0.5 text-[11px] font-bold whitespace-nowrap text-black shadow" style={{ left: `${BX0 * 100}%`, top: `calc(${BY0 * 100}% - 1.6rem)` }}>{t("l.demo.disease")} · {DEMO.match}%</span>
                  </motion.div>
                )}
              </PhotoStage>
            </motion.div>
          </motion.div>
          {stage === "photo" && <>
            <div className="absolute inset-x-0 top-0 flex items-center justify-between bg-linear-to-b from-black/55 to-transparent px-4 pt-3 pb-8 text-xs font-medium text-white"><span className="flex items-center gap-1.5"><span className="size-2 animate-pulse rounded-full bg-red-500" />AI Crop Scan</span><span>{t("l.demo.focus")}</span></div>
            <AnimatePresence><motion.div key="flash" className="pointer-events-none absolute inset-0 bg-white" initial={{ opacity: 0 }} animate={{ opacity: [0, 0, 0.9, 0] }} transition={{ duration: 2.2, times: [0, 0.78, 0.84, 1] }} /></AnimatePresence>
            <div className="absolute inset-x-0 bottom-5 flex flex-col items-center gap-2">
              <motion.span animate={{ scale: [1, 1, 0.86, 1] }} transition={{ duration: 2.2, times: [0, 0.76, 0.82, 0.9] }} className="grid size-16 place-items-center rounded-full border-4 border-white bg-white/25 backdrop-blur"><span className="size-11 rounded-full bg-white" /></motion.span>
            </div>
          </>}
          {stage === "scan" && <>
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-black/20" />
            <div aria-hidden className="pointer-events-none absolute inset-0 opacity-25 [background-image:linear-gradient(#8fd19e33_1px,transparent_1px),linear-gradient(90deg,#8fd19e33_1px,transparent_1px)] [background-size:22px_22px]" />
            <motion.div aria-hidden className="pointer-events-none absolute inset-x-0 h-24 bg-linear-to-b from-transparent via-leaf/35 to-transparent" initial={{ top: "-12%" }} animate={{ top: ["-12%", "92%"] }} transition={{ duration: 1.7, ease: "easeInOut" }}>
              <div className="absolute inset-x-0 top-1/2 h-0.5 bg-[#eafff0] shadow-[0_0_18px_4px_#8fd19e]" />
            </motion.div>
            <div className="absolute inset-x-0 bottom-5 flex justify-center"><span className="flex items-center gap-2 rounded-full bg-forest-deep/85 px-3 py-1.5 text-sm text-ivory backdrop-blur"><ScanLine className="size-4 animate-pulse" />{t("l.demo.checking")}</span></div>
          </>}
          <AnimatePresence>
            {stage === "result" && (
              <motion.div key="card" className="absolute inset-x-3 bottom-3 rounded-2xl bg-paper p-3.5 shadow-xl" initial={{ y: "110%" }} animate={{ y: 0 }} exit={{ y: "110%" }} transition={{ type: "spring", stiffness: 260, damping: 26 }}>
                <div className="flex items-start justify-between gap-2">
                  <div><p className="text-xs font-semibold tracking-wide text-muted uppercase">{t("l.demo.crop")}</p><p className="text-xl leading-tight font-bold text-ink">{t("l.demo.disease")}</p></div>
                  <span className="rounded-full bg-orange-500 px-2 py-0.5 text-xs font-semibold text-white">{t("l.demo.act")}</span>
                </div>
                <p className="mt-1 flex items-center gap-1 text-xs font-medium text-emerald-700"><CheckCircle2 className="size-3.5" />{t("l.demo.agree")}</p>
                <div className="mt-2 flex justify-between text-xs font-medium text-ink"><span>{t("l.demo.match")}</span><span className="tabular">{DEMO.match}%</span></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-line"><motion.div className="h-full rounded-full bg-emerald-500" initial={{ width: 0 }} animate={{ width: `${DEMO.match}%` }} transition={{ delay: 0.3, duration: 0.8 }} /></div>
                <div className="relative mt-2 flex h-2 overflow-hidden rounded-full"><div className="w-1/6 bg-emerald-500" /><div className="w-1/3 bg-amber-400" /><div className="flex-1 bg-red-600" /><motion.span className="absolute top-1/2 size-3 -translate-y-1/2 rounded-full border-2 border-white bg-ink shadow" initial={{ left: 0 }} animate={{ left: `${(DEMO.severity / 30) * 100}%` }} transition={{ delay: 0.5, duration: 0.7 }} /></div>
                <p className="mt-1 text-xs text-muted">{t("l.demo.spreading")}</p>
                <ul className="mt-2 grid gap-1 text-[13px] text-ink">
                  {([[Timer, "l.demo.spray", "text-emerald-700"], [Store, "l.demo.price", "text-orange-700"], [IndianRupee, "l.demo.pays", "text-emerald-700"]] as const).map(([I, k, c], i) => (
                    <motion.li key={k} className="flex items-center gap-1.5" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.6 + i * 0.25 }}><I className={cn("size-4 shrink-0", c)} />{t(k)}</motion.li>))}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-sm text-ivory/70">{t("l.demo.note")}</figcaption>
    </figure>
  );
}

/** The three steps, each with its own small animation; the one playing now is lit up. */
export function HowSteps() {
  const { t } = useI18n();
  const [stage, setStage] = useStage();
  const step = STAGES.indexOf(stage);
  const icon = [Camera, ScanLine, CheckCircle2];
  return (
    <ol className="grid gap-5 lg:grid-cols-[1fr_auto_1fr_auto_1fr] lg:items-stretch">
      {STAGES.map((x, i) => {
        const I = icon[i], on = i === step;
        return [
          <li key={x} className="contents">
            <button type="button" onClick={() => setStage(x)} className={cn("grid content-start gap-4 rounded-2xl border-2 p-5 text-left transition-all duration-500", on ? "scale-[1.02] border-leaf bg-white/10 shadow-xl shadow-black/20" : "border-ivory/15 bg-white/5")}>
              <span className="flex items-center gap-3">
                <span className={cn("grid size-12 place-items-center rounded-full text-lg font-bold transition-colors", on ? "bg-leaf text-forest-deep" : "bg-ivory/15 text-ivory")}><I className="size-6" aria-hidden /></span>
                <span className="text-sm font-semibold tracking-wider text-leaf uppercase">{t("l.how.step", { n: i + 1 })}</span>
              </span>
              <MiniScene stage={x} on={on} />
              <span><span className="block text-2xl font-semibold">{t(`l.how.${i + 1}` as "l.how.1")}</span><span className="mt-1 block text-ivory/80">{t(`l.how.${i + 1}t` as "l.how.1t")}</span></span>
            </button>
          </li>,
          i < 2 && (
            <li key={`${x}-arrow`} aria-hidden className="grid place-items-center">
              <svg viewBox="0 0 60 24" className="h-6 w-14 rotate-90 lg:rotate-0"><motion.path d="M2 12 H50 M42 4 L52 12 L42 20" stroke={step > i ? "#8fd19e" : "#ffffff40"} strokeWidth="3" fill="none" strokeDasharray="6 5" animate={{ strokeDashoffset: [22, 0] }} transition={{ duration: 0.9, repeat: Infinity, ease: "linear" }} /></svg>
            </li>
          ),
        ];
      })}
    </ol>
  );
}

function MiniScene({ stage, on }: { stage: Stage; on: boolean }) {
  return (
    <div className="relative aspect-[16/10] overflow-hidden rounded-xl bg-black">
      <div className={cn("absolute inset-0 transition-transform duration-700", stage === "photo" && on && "scale-105")}>
        <PhotoStage className="h-[160%] -top-[30%]">
          {stage !== "photo" && on && <Mask sweep={stage === "scan"} />}
          {stage !== "photo" && on && <Brackets x0={BX0} y0={BY0} x1={BX1} y1={BY1} size={9} />}
        </PhotoStage>
      </div>
      {stage === "photo" && <span className={cn("absolute right-3 bottom-3 grid size-10 place-items-center rounded-full border-[3px] border-white bg-white/30 transition-opacity", on ? "opacity-100" : "opacity-60")}><span className="size-6 rounded-full bg-white" /></span>}
      {stage === "scan" && on && <motion.div aria-hidden className="absolute inset-x-0 h-0.5 bg-[#eafff0] shadow-[0_0_14px_4px_#8fd19e]" animate={{ top: ["4%", "94%", "4%"] }} transition={{ duration: 2, ease: "easeInOut", repeat: Infinity }} />}
      {stage === "result" && (
        <div className={cn("absolute inset-x-2 bottom-2 rounded-lg bg-paper p-2 text-ink shadow transition-all duration-500", on ? "translate-y-0 opacity-100" : "translate-y-4 opacity-70")}>
          <div className="h-2 w-2/3 rounded-full bg-ink/80" />
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line"><div className={cn("h-full rounded-full bg-emerald-500 transition-all duration-1000", on ? "w-[93%]" : "w-0")} /></div>
          <div className="mt-1.5 flex gap-1"><span className="h-3 w-10 rounded-full bg-orange-400" /><span className="h-3 w-8 rounded-full bg-sky-400" /><span className="h-3 w-12 rounded-full bg-emerald-400" /></div>
        </div>
      )}
    </div>
  );
}

const GET = [
  { k: "what", icon: Bug, tone: "bg-rose-100 text-rose-700" },
  { k: "why", icon: CloudRain, tone: "bg-sky-100 text-sky-700" },
  { k: "spread", icon: TrendingUp, tone: "bg-orange-100 text-orange-700" },
  { k: "do", icon: CheckCircle2, tone: "bg-emerald-100 text-emerald-700" },
  { k: "fert", icon: Sprout, tone: "bg-amber-100 text-amber-700" },
  { k: "spray", icon: Timer, tone: "bg-teal-100 text-teal-700" },
  { k: "price", icon: Store, tone: "bg-orange-100 text-orange-800" },
  { k: "harvest", icon: Wheat, tone: "bg-lime-100 text-lime-800" },
] as const;

/** What a result contains, in the colours the result page uses for the same parts. */
export function ResultParts() {
  const { t } = useI18n();
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {GET.map(({ k, icon: I, tone }, i) => (
        <motion.li key={k} className="rounded-2xl border border-line bg-paper p-5 shadow-xs" initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: (i % 4) * 0.08, duration: 0.45 }}>
          <span className={cn("grid size-11 place-items-center rounded-full", tone)}><I className="size-5" aria-hidden /></span>
          <h3 className="mt-3 text-xl font-semibold">{t(`l.get.${k}`)}</h3>
          <p className="mt-1 text-muted">{t(`l.get.${k}.t`)}</p>
        </motion.li>))}
    </ul>
  );
}
