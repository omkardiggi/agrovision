"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL } from "./config";
import { getToken, signOut } from "./session";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

type Opts = { method?: string; json?: unknown; form?: FormData; signal?: AbortSignal; auth?: boolean };

async function request(path: string, o: Opts = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (o.auth !== false) {
    const t = getToken();
    if (!t) { toSignIn(); throw new ApiError(401, "unauthorized", "Please sign in"); }
    headers.Authorization = `Bearer ${t}`;
  }
  if (o.json !== undefined) headers["Content-Type"] = "application/json";
  let r: Response;
  try {
    r = await fetch(`${API_URL}/api/v1${path}`, { method: o.method ?? "GET", headers, body: o.form ?? (o.json !== undefined ? JSON.stringify(o.json) : undefined), signal: o.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "offline", "The server cannot be reached");
  }
  if (!r.ok) {
    // the session ended (password changed on another device, account removed): sign in again
    if (r.status === 401 && o.auth !== false) toSignIn();
    const b = await r.json().catch(() => null);
    throw new ApiError(r.status, b?.error?.code ?? "http_error", b?.error?.message ?? r.statusText, b?.error?.details);
  }
  return r;
}

function toSignIn() {
  signOut(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
}

export async function api<T>(path: string, o?: Opts): Promise<T> {
  const r = await request(path, o);
  return (r.status === 204 ? undefined : await r.json()) as T;
}

export async function apiBlob(path: string): Promise<Blob> {
  return (await request(path)).blob();
}

/** Signed media links are relative to the API. */
export const media = (u: string | null | undefined) => (u ? API_URL + u : undefined);

export type Loaded<T> = { data: T | null; error: ApiError | null; loading: boolean; reload: () => Promise<void>; set: (d: T) => void };

/** After this long a page stops waiting and offers "try again". Longer than the server's own limit for satellite images. */
const PATIENCE_MS = 120_000;

/** Loads `path` (null = wait). Keeps showing old data while reloading, and ignores answers that arrive too late. */
export function useApi<T>(path: string | null, opts?: { auth?: boolean }): Loaded<T> {
  const [s, setS] = useState<{ data: T | null; error: ApiError | null; loading: boolean; path: string | null }>({ data: null, error: null, loading: path !== null, path });
  const ctl = useRef<AbortController | null>(null);
  const auth = opts?.auth;
  const load = useCallback(async () => {
    ctl.current?.abort();
    if (path === null) { setS({ data: null, error: null, loading: false, path }); return; }
    const c = (ctl.current = new AbortController());
    setS((p) => ({ data: p.path === path ? p.data : null, error: null, loading: true, path }));
    let late = false;
    const timer = setTimeout(() => { late = true; c.abort(); }, PATIENCE_MS);
    try {
      const data = await api<T>(path, { signal: c.signal, auth });
      if (!c.signal.aborted) setS({ data, error: null, loading: false, path });
    } catch (e) {
      if (late) setS((p) => ({ ...p, error: new ApiError(0, "offline", "The server cannot be reached"), loading: false }));
      else if (!c.signal.aborted) setS((p) => ({ ...p, error: e instanceof ApiError ? e : new ApiError(0, "unknown", String(e)), loading: false }));
    } finally {
      clearTimeout(timer);
    }
  }, [path, auth]);
  useEffect(() => { void load(); return () => ctl.current?.abort(); }, [load]);
  const set = useCallback((d: T) => setS((p) => ({ ...p, data: d })), []);
  return { data: s.path === path ? s.data : null, error: s.error, loading: s.loading || s.path !== path, reload: load, set };
}
