import "server-only";
import { createServerClient } from "@supabase/ssr";
import { isAuthApiError, isAuthSessionMissingError, type SupabaseClient, type User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { cookieOptions } from "./cookie-options";

// Supabase には画面（ブラウザ）からは行かず、いつもこのサーバーから行く。

export function supabaseEnv(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL と SUPABASE_PUBLISHABLE_KEY を環境の値に入れてください");
  }
  return { url, key };
}

export async function createClient(): Promise<SupabaseClient> {
  // 先にクッキーを読む（これで、組み立ての時でなく開くたびに作る画面になる）
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();
  return createServerClient(url, key, {
    cookieOptions,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // 画面を作る途中では書けない。印の書き直しは proxy.ts がする。
        }
      },
    },
  });
}

/**
 * 入っている人。印は Supabase に聞いて確かめる（手元で読むだけにしない）。
 * 印が無い・断られた時だけ「入っていない」とし、通信の失敗などは失敗として投げる
 * （打っている途中の字を消して入口へ戻さないため）。
 */
export async function currentUser(supabase: SupabaseClient): Promise<User | null> {
  const { data, error } = await supabase.auth.getUser();
  if (!error) return data.user;
  if (isAuthSessionMissingError(error)) return null;
  if (isAuthApiError(error) && (error.status === 401 || error.status === 403)) return null;
  throw new Error("ログインの確かめに失敗しました");
}

export type Profile = { nickname: string; handle: string };

/** 自分の名前の1行。まだ作っていなければ null */
export async function myProfile(supabase: SupabaseClient, user: User): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("nickname, handle")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw new Error("名前を読めませんでした");
  return data;
}
