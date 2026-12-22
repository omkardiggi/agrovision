import { cn } from "@/lib/utils";

/** Four field parcels, one of them under the scan line. */
export function Logo({ className, light }: { className?: string; light?: boolean }) {
  const a = light ? "#f6f4ea" : "#0f3a2b";
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-[1.2rem] leading-none font-semibold tracking-[-0.01em]", className)} style={{ fontStretch: "112%" }}>
      <svg viewBox="0 0 28 28" className="size-7 shrink-0" aria-hidden><path d="M1 3 12 1v11L1 13Z" fill={a} /><path d="m14.5.8 12.5 2V12l-12.5-.3Z" fill={light ? "#8fd19e" : "#12805c"} /><path d="m1 15.5 11-1V27L1 25Z" fill={light ? "#8fd19e" : "#12805c"} opacity=".55" /><path d="m14.5 14.2 12.5.3V25l-12.5 2Z" fill="#d8b365" /></svg>
      AgroVision AI
    </span>
  );
}
