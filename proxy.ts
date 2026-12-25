import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { logFailure } from "@/lib/log";
import { cookieOptions } from "@/lib/supabase/cookie-options";
import { cookiesToWrite, guardedFetch, UNREACHABLE_HEADER } from "@/lib/supabase/reach";

// どの画面を開く時も、ここを先に通る。
// 1. その時だけの合言葉（nonce）を作り、決まったスクリプトだけが動く守り（CSP）を付ける
// 2. ログインの印が古くなっていたら、Supabase に聞いて新しくする

function contentSecurityPolicy(nonce: string, supabaseOrigin: string): string {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self'${dev ? " 'unsafe-inline'" : ` 'nonce-${nonce}'`}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    // Google で入る時は、Supabase を通って Google の画面へ移る
    `form-action 'self' ${supabaseOrigin} https://accounts.google.com`,
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const url = process.env.SUPABASE_URL ?? "";
  const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
  const csp = contentSecurityPolicy(nonce, url ? new URL(url).origin : "");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("content-security-policy", csp);
  // この印は、ここだけが付ける（外から付けて来た物は消す）
  requestHeaders.delete(UNREACHABLE_HEADER);
  // 新しくした印を返事に書く物。返事を作り直しても、同じ物を書けるように持っておく
  let writeSession: ((made: NextResponse) => void) | undefined;
  const next = () => {
    const made = NextResponse.next({ request: { headers: requestHeaders } });
    writeSession?.(made);
    return made;
  };
  let response = next();

  if (url && key) {
    const { fetch, reach } = guardedFetch();
    const supabase = createServerClient(url, key, {
      cookieOptions,
      global: { fetch },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(all, headers) {
          // 更新できなかっただけの時は、印を消さずに残す（次に開いた時に、入ったまま続けられるように）
          const cookiesToSet = cookiesToWrite(reach, all);
          if (cookiesToSet.length === 0) return;
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          requestHeaders.set("cookie", request.headers.get("cookie") ?? "");
          writeSession = (made) => {
            for (const { name, value, options } of cookiesToSet) made.cookies.set(name, value, options);
            for (const [name, value] of Object.entries(headers)) made.headers.set(name, value);
          };
          response = next();
        },
      },
    });
    // 印を確かめ、古ければ新しくする（ページの側では getUser で本人かを確かめ直す）
    await supabase.auth.getClaims();
    if (reach.unreachable) {
      logFailure("proxy.session", reach.failure);
      // 画面の側では聞き直さず、すぐに失敗の画面を出す
      requestHeaders.set(UNREACHABLE_HEADER, "1");
      response = next();
    }
  }

  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|fonts/|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
