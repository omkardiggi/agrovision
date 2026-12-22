import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { ChatWidget } from "@/components/chat-widget";
import { I18nProvider } from "@/lib/i18n";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AgroVision AI", template: "%s | AgroVision AI" },
  description: "Scan a leaf photo, find the crop disease and get clear steps, spray timing, mandi prices and harvest in rupees.",
};
export const viewport: Viewport = { themeColor: "#0f3a2b", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><body><I18nProvider>{children}<ChatWidget /></I18nProvider></body></html>;
}
