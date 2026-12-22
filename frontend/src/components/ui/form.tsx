"use client";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const box = "min-h-11 w-full rounded-field border border-ink/30 bg-paper px-3 py-2 text-ink placeholder:text-muted hover:border-ink/55 disabled:bg-ivory disabled:text-muted aria-invalid:border-danger";

export function Field({ label, hint, error, optional, className, children }: { label: string; hint?: string; error?: string | null; optional?: string; className?: string; children: (p: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode }) {
  const id = useId();
  const msg = error ?? hint;
  return (
    <div className={cn("grid content-start gap-1", className)}>
      <label htmlFor={id} className="text-[15px] font-medium">{label}{optional && <span className="font-normal text-muted"> ({optional})</span>}</label>
      {children({ id, "aria-describedby": msg ? `${id}-m` : undefined, "aria-invalid": error ? true : undefined })}
      {msg && <p id={`${id}-m`} className={cn("text-sm", error ? "text-danger" : "text-muted")}>{msg}</p>}
    </div>
  );
}
export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(box, className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea className={cn(box, "min-h-20", className)} {...p} />;
export const Select = ({ className, ...p }: ComponentProps<"select">) => <select className={cn(box, "pr-8", className)} {...p} />;
export function Check({ label, className, ...p }: { label: ReactNode } & ComponentProps<"input">) {
  return <label className={cn("flex min-h-9 cursor-pointer items-center gap-2.5", className)}><input type="checkbox" className="size-5 shrink-0 accent-emerald" {...p} /><span>{label}</span></label>;
}
