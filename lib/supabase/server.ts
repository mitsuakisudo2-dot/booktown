import "server-only";
import { createServerClient } from "@supabase/ssr";
import { isAuthApiError, isAuthSessionMissingError, type SupabaseClient, type User } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { failureOf } from "@/lib/log";
import { cookieOptions } from "./cookie-options";
import { cookiesToWrite, guardedFetch, SESSION_COOKIE, UNREACHABLE_HEADER, type Reach } from "./reach";

// Supabase には画面（ブラウザ）からは行かず、いつもこのサーバーから行く。

export function supabaseEnv(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL と SUPABASE_PUBLISHABLE_KEY を環境の値に入れてください");
  }
  return { url, key };
}

const reaches = new WeakMap<SupabaseClient, Reach>();

export async function createClient(): Promise<SupabaseClient> {
  // 先にクッキーを読む（これで、組み立ての時でなく開くたびに作る画面になる）
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();
  const { fetch, reach } = guardedFetch();
  if ((await headers()).has(UNREACHABLE_HEADER)) reach.unreachable = true;
  const supabase = createServerClient(url, key, {
    cookieOptions,
    global: { fetch },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToWrite(reach, cookiesToSet)) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // 画面を作る途中では書けない。印の書き直しは proxy.ts がする。
        }
      },
    },
  });
  reaches.set(supabase, reach);
  return supabase;
}

/** Supabase に届かないと、もう分かっているか */
export function isUnreachable(supabase: SupabaseClient): boolean {
  return reaches.get(supabase)?.unreachable ?? false;
}

/** この端末のログインの印を消す（Supabase に届かない時でも、必ず出られるように） */
export async function forgetSession(): Promise<void> {
  const cookieStore = await cookies();
  for (const { name } of cookieStore.getAll()) {
    if (SESSION_COOKIE.test(name)) cookieStore.set(name, "", { ...cookieOptions, maxAge: 0 });
  }
}

/**
 * 入っている人。印は Supabase に聞いて確かめる（手元で読むだけにしない）。
 * 印が無い・断られた時だけ「入っていない」とし、通信の失敗などは失敗として投げる
 * （打っている途中の字を消して入口へ戻さないため）。
 */
export async function currentUser(supabase: SupabaseClient): Promise<User | null> {
  // proxy.ts で届かなかったなら、ここで聞き直さない（待つ時間が2倍になるため）
  if (isUnreachable(supabase)) throw new Error("ログインの確かめに失敗しました");
  const { data, error } = await supabase.auth.getUser();
  if (!error) return data.user;
  // 印の更新に失敗しただけなら、「入っていない」とは見ない
  if (isUnreachable(supabase)) throw failureOf("ログインの確かめに失敗しました", reaches.get(supabase)?.failure);
  if (isAuthSessionMissingError(error)) return null;
  if (isAuthApiError(error) && (error.status === 401 || error.status === 403)) return null;
  throw failureOf("ログインの確かめに失敗しました", error);
}

export type Profile = { nickname: string; handle: string };

/** 自分の名前の1行。まだ作っていなければ null */
export async function myProfile(supabase: SupabaseClient, user: User): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("nickname, handle")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw failureOf("名前を読めませんでした", error);
  return data;
}
