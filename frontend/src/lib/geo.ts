/** Area of a longitude/latitude ring in square metres on a sphere. Only a live preview: the saved area is measured by PostGIS. */
export function ringArea(r: [number, number][]): number {
  if (r.length < 3) return 0;
  const R = 6371008.8, rad = Math.PI / 180;
  const s = r.reduce((a, [x1, y1], i) => { const [x2, y2] = r[(i + 1) % r.length]; return a + (x2 - x1) * rad * (2 + Math.sin(y1 * rad) + Math.sin(y2 * rad)); }, 0);
  return Math.abs((s * R * R) / 2);
}

/** Reads `?at=longitude,latitude`. Anything that is not a place on Earth is ignored. */
export function pointFrom(search: string): [number, number] | null {
  const m = /^(-?\d{1,3}(?:\.\d+)?),(-?\d{1,2}(?:\.\d+)?)$/.exec(new URLSearchParams(search).get("at") ?? "");
  const p = m && ([+m[1], +m[2]] as [number, number]);
  return p && Math.abs(p[0]) <= 180 && p[1] >= -80 && p[1] <= 83 ? p : null;
}
