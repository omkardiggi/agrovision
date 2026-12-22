"use client";
/** The sign-in session: a token from the AgroVision API, kept in a cookie so the website's server can send signed-out visitors to the sign-in page. The API checks the token on every request. */
export const SESSION_COOKIE = "av_session";
const DAYS = 30;
const channel = () => (typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("agrovision-session"));

export function getToken(): string | null {
  if (typeof document === "undefined") return null;
  const c = document.cookie.split("; ").find((x) => x.startsWith(SESSION_COOKIE + "="));
  const t = c ? decodeURIComponent(c.slice(SESSION_COOKIE.length + 1)) : null;
  return t && !expired(t) ? t : null;
}

export function setToken(t: string) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${SESSION_COOKIE}=${encodeURIComponent(t)}; Path=/; Max-Age=${DAYS * 86400}; SameSite=Lax${secure}`;
}

export const signedIn = () => getToken() !== null;

/** Ends the session in this tab and in every other open tab of the site. */
export function signOut(to = "/login") {
  document.cookie = `${SESSION_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
  const ch = channel();
  ch?.postMessage("signed-out");
  ch?.close();
  location.assign(to);
}

export function onSignOut(cb: () => void): () => void {
  const ch = channel();
  if (!ch) return () => {};
  ch.onmessage = (e) => { if (e.data === "signed-out") cb(); };
  return () => ch.close();
}

/** Reads the expiry without checking the signature. Only the API decides whether a token is valid. */
export function expired(token: string, now = Date.now()): boolean {
  try {
    const b = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const exp = JSON.parse(atob(b.padEnd(b.length + ((4 - (b.length % 4)) % 4), "="))).exp;
    return typeof exp !== "number" || exp * 1000 <= now;
  } catch {
    return true;
  }
}
