"use server";

import { randomInt } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { handleCandidates } from "@/lib/names/dice";
import { isProblem, type Problem, type Problems } from "@/lib/names/rules";
import { logFailure } from "@/lib/log";
import { appOrigin } from "@/lib/origin";
import { createClient, currentUser, myProfile } from "@/lib/supabase/server";

// 画面から呼ぶサーバーの処理。どれも最初に「だれが入っているか」を確かめ直す。
// 届いた値は信じず、字の種類と長さを見てから使う。

const LIMIT = 200;

function text(value: unknown): string {
  // 字の途中（絵文字などの2つで1字の所）で切らないよう、字の単位で数えて切る
  return typeof value === "string" ? Array.from(value.slice(0, LIMIT * 2)).slice(0, LIMIT).join("") : "";
}

type Client = Awaited<ReturnType<typeof createClient>>;

/** だれが入っているか。Supabase に届かない時は undefined（記録に種類だけ残す） */
function whoIsIn(supabase: Client, where: string) {
  return currentUser(supabase).catch((e: unknown) => {
    logFailure(`${where}.user`, e);
    return undefined;
  });
}

/** 回数の上限に当たった時の印（データの置き場が返す） */
function tooMany(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PT429";
}

export async function signInWithGoogle(): Promise<void> {
  const h = await headers();
  const origin = appOrigin(h.get("x-forwarded-host") ?? h.get("host"), h.get("x-forwarded-proto"), process.env);
  if (!origin) {
    logFailure("signIn.origin");
    redirect("/?e=failed");
  }
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback`,
      // 前に選んだ Google アカウントで勝手に進まず、毎回選べるようにする
      queryParams: { prompt: "select_account" },
    },
  });
  if (error || !data.url) {
    logFailure("signIn", error);
    redirect("/?e=failed");
  }
  redirect(data.url);
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  // この端末だけ出る（ほかの端末は入ったまま）
  await supabase.auth.signOut({ scope: "local" });
  redirect("/");
}

type Failure = { error: "signed_out" | "failed" | "too_many" };
type CheckResult = Problems | Failure;

/** 打っている途中の呼び名と ID に問題が無いか（ID が使われているかを含む） */
export async function checkName(nickname: unknown, handle: unknown): Promise<CheckResult> {
  const supabase = await createClient();
  const user = await whoIsIn(supabase, "checkName");
  if (user === undefined) return { error: "failed" };
  if (!user) return { error: "signed_out" };
  const { data, error } = await supabase.rpc("check_name", {
    nickname: text(nickname),
    handle: text(handle),
  });
  if (tooMany(error)) return { error: "too_many" };
  if (error || typeof data !== "object" || data === null) {
    logFailure("checkName", error);
    return { error: "failed" };
  }
  const result = data as Record<string, unknown>;
  return {
    nickname: isProblem(result.nickname) ? result.nickname : null,
    handle: isProblem(result.handle) ? result.handle : null,
  };
}

/** サイコロの ID。呼び名をサイコロで作った直後なら、その読みを先に試す。空いている物だけを返す */
export async function rollHandle(reading: unknown): Promise<{ handle: string } | Failure> {
  const supabase = await createClient();
  const user = await whoIsIn(supabase, "rollHandle");
  if (user === undefined) return { error: "failed" };
  if (!user) return { error: "signed_out" };
  const random = () => randomInt(0, 1_000_000) / 1_000_000;
  const candidates = handleCandidates(typeof reading === "string" ? reading : null, random);
  // 候補をまとめて1回で聞く（1回と数える）
  const { data, error } = await supabase.rpc("first_free_handle", { candidates });
  if (tooMany(error)) return { error: "too_many" };
  if (error) {
    logFailure("rollHandle", error);
    return { error: "failed" };
  }
  if (typeof data === "string" && candidates.includes(data)) return { handle: data };
  logFailure("rollHandle.noFreeHandle");
  return { error: "failed" };
}

type SaveResult = { problems: Problems } | Failure;

/** 名前を保存する。初めてなら作り、あれば直す。うまくいけば「わたし」へ */
export async function saveName(nickname: unknown, handle: unknown): Promise<SaveResult> {
  const supabase = await createClient();
  const user = await whoIsIn(supabase, "saveName");
  if (user === undefined) return { error: "failed" };
  if (!user) return { error: "signed_out" };

  const values = { nickname: text(nickname), handle: text(handle) };
  const existing = await myProfile(supabase, user).catch((e: unknown) => {
    logFailure("saveName.profile", e);
    return undefined;
  });
  if (existing === undefined) return { error: "failed" };
  // 直した行を返してもらい、1行も直らなかった時を「できた」と見ない
  const { data, error } = existing
    ? await supabase.from("profiles").update(values).eq("user_id", user.id).select("user_id")
    : await supabase.from("profiles").insert(values).select("user_id");

  if (tooMany(error)) return { error: "too_many" };
  if (error) {
    // ほかの画面で先に作り終えていた時は、そのまま「わたし」へ
    if (error.code === "23505" && error.message?.includes("profiles_pkey")) redirect("/me");
    const problem = problemFromError(error);
    if (problem) {
      const isNickname = problem.startsWith("nickname_");
      return { problems: { nickname: isNickname ? problem : null, handle: isNickname ? null : problem } };
    }
    logFailure("saveName", error);
    return { error: "failed" };
  }
  if (!data || data.length !== 1) {
    logFailure("saveName.noRow");
    return { error: "failed" };
  }
  redirect("/me");
}

function problemFromError(error: { code?: string; message?: string }): Problem | null {
  if (error.code === "23514" && isProblem(error.message)) return error.message;
  if (error.code === "23505" && error.message?.includes("profiles_handle_key")) return "handle_taken";
  return null;
}
