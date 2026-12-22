import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { AuthAside } from "@/components/auth-aside";
import { Logo } from "@/components/brand";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <main className="flex flex-col px-5 py-6 sm:px-10"><Link href="/" className="self-start"><Logo /></Link><div className="flex flex-1 items-center justify-center py-10">{children}</div></main>
      <div className="relative hidden overflow-hidden bg-forest-deep lg:block"><Image src="/imagery/field-true-color.webp" alt="" fill sizes="55vw" className="object-cover" priority /><div className="absolute inset-0 bg-linear-to-t from-forest-deep via-forest-deep/20 to-transparent" /><AuthAside /></div>
    </div>
  );
}
