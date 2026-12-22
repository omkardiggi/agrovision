import { tr, type T } from "@/lib/i18n";
import type { Reason } from "@/lib/types";
const f = (n?: number) => (n == null ? "–" : n.toFixed(2));
export const reasonText = (t: T, r: Reason) => tr(t, "m.r.", r.code, { value: f(r.value), median: f(r.farm_median) });
