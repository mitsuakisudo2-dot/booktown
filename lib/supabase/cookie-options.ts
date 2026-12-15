import type { CookieOptionsWithName } from "@supabase/ssr";

// ログインの印のクッキー。画面の JavaScript からは読めず（httpOnly）、
// ほかのサイトから送られる書き込みには付かない（lax）。
export const cookieOptions: CookieOptionsWithName = {
  path: "/",
  sameSite: "lax",
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
};
