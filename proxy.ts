import { NextResponse, type NextRequest } from "next/server";

// Every visitor gets a private sandbox workspace, identified by a random cookie. Set here — before any page
// or API call runs — so the very first requests from a new browser all agree on the same workspace.
const COOKIE = "cm_ws";

export function proxy(request: NextRequest) {
  if (request.cookies.get(COOKIE)?.value) return NextResponse.next();
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const id = `ws_${Array.from(bytes, (b) => (b % 36).toString(36)).join("")}`;
  const headers = new Headers(request.headers);
  const existing = headers.get("cookie");
  headers.set("cookie", `${existing ? `${existing}; ` : ""}${COOKIE}=${id}`);
  const response = NextResponse.next({ request: { headers } });
  response.cookies.set({
    name: COOKIE,
    value: id,
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|samples/|favicon.ico|icon.svg).*)"],
};
