import type { Lang } from "./i18n";

const L: Record<Lang, string> = { en: "en-IN", hi: "hi-IN-u-nu-latn", kn: "kn-IN-u-nu-latn" };
export const fmtDate = (d: string, l: Lang, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) => new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString(L[l], o);
export const fmtTime = (d: string, l: Lang) => new Date(d).toLocaleString(L[l], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const num = (n: number, l: Lang, digits = 0) => n.toLocaleString(L[l], { maximumFractionDigits: digits });
export const money = (n: number, l: Lang, digits = 0) => n.toLocaleString(L[l], { style: "currency", currency: "INR", maximumFractionDigits: digits });
export const pct = (n: number | null | undefined, digits = 0) => (n == null ? "–" : `${(n * 100).toFixed(digits)}%`);
export const ha = (m2: number) => m2 / 10000;
export const acres = (m2: number) => m2 / 4046.8564224;
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
