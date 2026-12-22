import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const buttonStyle = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-field font-semibold transition-colors disabled:opacity-55 [&_svg]:size-[1.15em] [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-forest text-ivory hover:bg-emerald",
        outline: "border border-forest/35 bg-paper text-forest hover:border-forest hover:bg-emerald-soft",
        ghost: "text-forest hover:bg-emerald-soft",
        light: "bg-ivory text-forest-deep hover:bg-leaf",
        danger: "bg-danger text-white hover:bg-danger/85",
      },
      size: { sm: "min-h-9 px-3 py-1 text-[15px]", md: "min-h-11 px-4 py-2", lg: "min-h-13 px-6 py-3 text-lg", icon: "size-11" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);
type Props = ComponentProps<"button"> & VariantProps<typeof buttonStyle> & { asChild?: boolean; busy?: boolean };

export function Button({ className, variant, size, asChild, busy, disabled, children, type = "button", ...p }: Props) {
  const C = asChild ? Slot.Root : "button";
  return (
    <C className={cn(buttonStyle({ variant, size }), className)} {...(asChild ? {} : { type, disabled: disabled || busy, "aria-busy": busy || undefined })} {...p}>
      {asChild ? children : <>{busy && <LoaderCircle className="animate-spin" aria-hidden />}{children}</>}
    </C>
  );
}
