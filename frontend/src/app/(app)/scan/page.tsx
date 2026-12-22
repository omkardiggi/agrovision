"use client";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ScanResult } from "./result";
import { ScanUpload } from "./upload";

function Route() {
  const q = useSearchParams(), id = q.get("id");
  return id ? <ScanResult key={id} id={id} /> : <ScanUpload />;
}
export default function Page() { return <Suspense><Route /></Suspense>; }
