import type { NextConfig } from "next";

const origin = (u?: string) => { try { return u ? new URL(u).origin : ""; } catch { return ""; } };
const api = origin(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000");
const tiles = "https://tiles.openfreemap.org https://server.arcgisonline.com";
const dev = process.env.NODE_ENV === "development";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${api} ${tiles}`,
  "font-src 'self' data:",
  // data: is for the small satellite images that the Map page receives inside the API answer
  `connect-src 'self' data: ${api} ${tiles}${dev ? " ws:" : ""}`,
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const config: NextConfig = {
  output: process.env.DOCKER_BUILD ? "standalone" : undefined,
  poweredByHeader: false,
  turbopack: { root: __dirname },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "Content-Security-Policy", value: csp },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=()" },
    ] }];
  },
};
export default config;
