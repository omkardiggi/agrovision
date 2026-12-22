import { NextResponse, type NextRequest } from "next/server";

const COOKIE = "av_session"; // the same name as in lib/session.ts

/** A session that has not run out yet. Only the API checks the signature, on every request. */
function current(token: string | undefined): boolean {
  if (!token) return false;
  try {
    const b = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const exp = JSON.parse(atob(b.padEnd(b.length + ((4 - (b.length % 4)) % 4), "="))).exp;
    return typeof exp === "number" && exp * 1000 > Date.now();
  } catch {
    return false;
  }
}

/** Sends signed-out visitors to the sign-in page. */
export function proxy(request: NextRequest) {
  if (current(request.cookies.get(COOKIE)?.value)) return NextResponse.next();
  const to = request.nextUrl.clone();
  to.pathname = "/login";
  to.search = `?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(to);
}

export const config = { matcher: ["/dashboard/:path*", "/scan/:path*", "/risk/:path*", "/finance/:path*", "/sell/:path*", "/farm/:path*", "/account/:path*"] };
