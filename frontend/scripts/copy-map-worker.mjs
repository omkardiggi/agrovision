// MapLibre starts its worker from a separate file, which the bundler does not include. It is served from public/map/ instead.
import { cpSync, mkdirSync } from "node:fs";
mkdirSync("public/map", { recursive: true });
for (const f of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) cpSync(`node_modules/maplibre-gl/dist/${f}`, `public/map/${f}`);
