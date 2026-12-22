"use client";
import { BookCheck, MessageCircle, RotateCcw, ScanLine, SendHorizontal, Sparkles, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { API_URL } from "@/lib/config";
import { cropName, LANGS, useI18n, type Lang, type T } from "@/lib/i18n";
import type { Key } from "@/lib/i18n/en";
import type { Knowledge } from "@/lib/types";
import { cn } from "@/lib/utils";
import { localize, SprayList } from "./knowledge";

type Msg =
  | { role: "user"; text: string }
  | { role: "ai"; text: string; done: boolean }
  | { role: "library"; entries: Knowledge[] }
  | { role: "error"; code: string };
type Line = { type: "knowledge"; entries: Knowledge[] } | { type: "token"; text: string } | { type: "done" } | { type: "error"; code: string };

const ERRORS: Record<string, Key> = { ai_offline: "chat.e.ai_offline", ai_missing: "chat.e.ai_missing", ai_off: "chat.e.ai_off", ai_failed: "chat.e.ai_failed", rate_limited: "chat.e.rate", offline: "chat.e.offline" };

/** What the model saw of earlier answers. Library answers are passed on by name only. */
type Turn = { role: "user" | "assistant"; text: string };
function history(msgs: Msg[]): Turn[] {
  return msgs.flatMap((m): Turn[] =>
    m.role === "user" ? [{ role: "user", text: m.text }]
      : m.role === "ai" && m.text ? [{ role: "assistant", text: m.text }]
        : m.role === "library" ? [{ role: "assistant", text: "Checked library answer about " + m.entries.map((e) => `${e.disease_name} (${e.crop})`).join(", ") }]
          : []).slice(-8);
}

/** The model writes simple Markdown: bold words and lists. Everything else stays plain text. */
function Rich({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <Fragment key={i}>{p}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) blocks.push(<ul key={blocks.length} className="grid list-disc gap-1 pl-5">{list.map((x, i) => <li key={i}>{inline(x)}</li>)}</ul>); list = []; };
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    const item = /^([*\-•]|\d+[.)])\s+(.*)$/.exec(l);
    if (item) { list.push(item[2]); continue; }
    flush();
    if (l) blocks.push(<p key={blocks.length}>{inline(l.replace(/^#+\s*/, ""))}</p>);
  }
  flush();
  return <div className="grid gap-2">{blocks}</div>;
}

function LibraryCard({ k: original, t, lang }: { k: Knowledge; t: T; lang: Lang }) {
  const k = localize(original, lang);
  const todo = [...k.cultural, ...k.organic].slice(0, 4);
  const list = (title: string, items: string[]) => items.length > 0 && <div><p className="font-semibold">{title}</p><ul className="grid list-disc gap-0.5 pl-5">{items.map((x) => <li key={x}>{x}</li>)}</ul></div>;
  return (
    <div className="grid gap-2.5">
      <p className="text-lg leading-tight font-semibold">{k.disease_name} <span className="font-normal text-muted">({cropName(t, k.crop)})</span></p>
      {list(t("k.symptoms"), k.symptoms.slice(0, 3))}
      {list(t("chat.todo"), todo)}
      {list(t("k.prevent"), k.prevention.slice(0, 3))}
      <div><p className="mb-1 font-semibold">{t("k.chemical")}</p><SprayList chemical={k.chemical} className="gap-2 text-[15px]" /></div>
      {k.sources[0] && <a href={k.sources[0].url} target="_blank" rel="noopener noreferrer" className="text-[15px] text-emerald underline underline-offset-3">{t("c.source")}: {k.sources[0].publisher}</a>}
    </div>
  );
}

export function ChatWidget() {
  const { t, lang, setLang } = useI18n();
  const still = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // a library card is long: show its start (the disease name); a written answer follows its newest words
  useEffect(() => {
    const last = msgs[msgs.length - 1];
    if (last?.role === "library") [...(end.current?.parentElement?.querySelectorAll("[data-card]") ?? [])].pop()?.scrollIntoView({ block: "start" });
    else end.current?.scrollIntoView({ block: "end" });
  }, [msgs, open]);
  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    if (status === null) fetch(`${API_URL}/api/v1/chat/status`).then((r) => r.json()).then((d) => setStatus(d.ai)).catch(() => setStatus("offline"));
  }, [open, status]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [open]);

  const update = (f: (last: Msg) => Msg) => setMsgs((m) => [...m.slice(0, -1), f(m[m.length - 1])]);

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const before = msgs;
    setInput("");
    setBusy(true);
    setMsgs([...before, { role: "user", text: q }, { role: "ai", text: "", done: false }]);
    try {
      const r = await fetch(`${API_URL}/api/v1/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: q.slice(0, 1000), lang, history: history(before) }) });
      if (!r.ok || !r.body) { const b = await r.json().catch(() => null); update(() => ({ role: "error", code: b?.error?.code ?? "ai_failed" })); return; }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let rest = "";
      for (;;) {
        const { value, done } = await reader.read();
        rest += dec.decode(value, { stream: !done });
        const lines = rest.split("\n");
        rest = lines.pop() ?? "";
        for (const l of lines.filter(Boolean)) {
          const d = JSON.parse(l) as Line;
          if (d.type === "knowledge") update(() => ({ role: "library", entries: d.entries }));
          else if (d.type === "token") update((m) => (m.role === "ai" ? { ...m, text: m.text + d.text } : m));
          else if (d.type === "error") update(() => ({ role: "error", code: d.code }));
          else update((m) => (m.role === "ai" ? { ...m, done: true } : m));
        }
        if (done) break;
      }
      update((m) => (m.role === "ai" ? { ...m, done: true } : m));
    } catch {
      update(() => ({ role: "error", code: "offline" }));
    } finally {
      setBusy(false);
    }
  }

  const bubble = "max-w-[92%] rounded-field px-3.5 py-2.5";
  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.section
            role="dialog" aria-label={t("chat.title")}
            initial={still ? false : { opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={still ? undefined : { opacity: 0, y: 16, scale: 0.98 }} transition={{ duration: 0.18 }}
            className="fixed right-3 bottom-[9.5rem] z-[55] flex h-[min(38rem,calc(100dvh-11rem))] w-[min(25rem,calc(100vw-1.5rem))] origin-bottom-right flex-col overflow-hidden rounded-field border border-line bg-paper shadow-2xl shadow-forest-deep/25 sm:right-5 lg:bottom-24"
          >
            <header className="flex items-start gap-2 bg-forest px-4 py-3 text-ivory">
              <Sparkles className="mt-1 size-5 shrink-0 text-leaf" aria-hidden />
              <div className="min-w-0 flex-1"><h2 className="font-semibold">{t("chat.title")}</h2><p className="text-sm text-ivory/75">{t("chat.sub")}</p></div>
              {msgs.length > 0 && <button onClick={() => !busy && setMsgs([])} disabled={busy} aria-label={t("chat.new")} title={t("chat.new")} className="grid size-9 place-items-center rounded-field hover:bg-ivory/15 disabled:opacity-50"><RotateCcw className="size-4.5" aria-hidden /></button>}
              <button onClick={() => setOpen(false)} aria-label={t("chat.close")} className="grid size-9 place-items-center rounded-field hover:bg-ivory/15"><X className="size-5" aria-hidden /></button>
            </header>
            <div role="group" aria-label={t("chat.lang")} className="flex gap-1 border-b border-line bg-ivory px-3 py-2">
              {LANGS.map((l) => <button key={l.id} lang={l.id} onClick={() => setLang(l.id)} aria-pressed={lang === l.id} className={cn("min-h-8 flex-1 rounded-field px-2 text-[15px] font-medium", lang === l.id ? "bg-forest text-ivory" : "text-forest hover:bg-emerald-soft")}>{l.name}</button>)}
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4" aria-live="polite">
              <div className="grid gap-3">
                <div className={cn(bubble, "bg-emerald-soft")}>{t("chat.hello")}</div>
                {(status === "offline" || status === "missing" || status === "off") && msgs.length === 0 && <div className={cn(bubble, "bg-warn-soft text-[15px] text-warn")}>{t(ERRORS[status === "missing" ? "ai_missing" : status === "off" ? "ai_off" : "ai_offline"])}</div>}
                {msgs.length === 0 && (
                  <div className="grid gap-2 pt-1">
                    {(["chat.q1", "chat.q2", "chat.q3"] as const).map((k) => <button key={k} onClick={() => send(t(k))} className="rounded-field border border-forest/30 bg-paper px-3 py-2 text-left text-[15px] text-forest hover:border-forest hover:bg-emerald-soft">{t(k)}</button>)}
                    <Link href="/scan" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-field px-3 py-2 text-[15px] font-medium text-emerald underline underline-offset-3"><ScanLine className="size-4.5" aria-hidden />{t("chat.scan")}</Link>
                  </div>
                )}
                {msgs.map((m, i) =>
                  m.role === "user" ? <div key={i} className={cn(bubble, "justify-self-end bg-forest text-ivory")}>{m.text}</div>
                    : m.role === "library" ? (
                      <div key={i} data-card className={cn(bubble, "grid scroll-mt-3 gap-3 border border-emerald/40 bg-paper")}>
                        <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald"><BookCheck className="size-4" aria-hidden />{t("chat.library")}</p>
                        {m.entries.map((e) => <LibraryCard key={e.id} k={e} t={t} lang={lang} />)}
                      </div>
                    )
                      : m.role === "error" ? <div key={i} className={cn(bubble, "bg-warn-soft text-warn")}>{t(ERRORS[m.code] ?? "chat.e.ai_failed")}</div>
                        : (
                          <div key={i} className={cn(bubble, "bg-ivory")}>
                            {m.text ? <Rich text={m.text} /> : <p className="flex items-center gap-2 text-muted"><span className="flex gap-1" aria-hidden>{[0, 1, 2].map((d) => <span key={d} className="size-1.5 animate-bounce rounded-full bg-emerald" style={{ animationDelay: `${d * 150}ms` }} />)}</span>{t("chat.thinking")}</p>}
                            {m.done && m.text && <p className="mt-2 border-t border-line pt-1.5 text-sm text-muted">{t("chat.ai_note")}</p>}
                          </div>
                        ))}
                <div ref={end} />
              </div>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); void send(input); }} className="flex items-end gap-2 border-t border-line bg-paper p-2.5">
              <textarea
                ref={box} value={input} onChange={(e) => setInput(e.target.value)} rows={1} maxLength={1000} placeholder={t("chat.placeholder")} aria-label={t("chat.placeholder")}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }}
                className="max-h-32 min-h-11 flex-1 resize-none rounded-field border border-ink/30 bg-paper px-3 py-2.5 outline-none focus:border-emerald"
              />
              <button type="submit" disabled={busy || !input.trim()} aria-label={t("chat.send")} className="grid size-11 shrink-0 place-items-center rounded-field bg-forest text-ivory hover:bg-emerald disabled:opacity-45"><SendHorizontal className="size-5" aria-hidden /></button>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
      <button
        onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? t("chat.close") : t("chat.open")}
        className="fixed right-3 bottom-20 z-[55] flex min-h-14 items-center gap-2 rounded-full bg-forest pr-5 pl-4 font-semibold text-ivory shadow-xl shadow-forest-deep/30 hover:bg-emerald sm:right-5 lg:bottom-6"
      >
        {open ? <X className="size-6" aria-hidden /> : <MessageCircle className="size-6" aria-hidden />}
        <span className="max-sm:sr-only">{t("chat.open")}</span>
      </button>
    </>
  );
}
