"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { handleCandidates } from "@/lib/names/dice";
import { isProblem, type Problems } from "@/lib/names/rules";
import { logFailure } from "@/lib/log";
import { appOrigin } from "@/lib/origin";
import { createClient, currentUser, forgetSession, isUnreachable } from "@/lib/supabase/server";

// 画面から呼ぶサーバーの処理。どれも最初に「だれが入っているか」を確かめ直す。
// 届いた値は信じず、字の種類と長さを見てから使う。

const LIMIT = 200;

function text(value: unknown): string {
  // 字の途中（絵文字などの2つで1字の所）で切らないよう、字の単位で数えて切る
  return typeof value === "string" ? Array.from(value.slice(0, LIMIT * 2)).slice(0, LIMIT).join("") : "";
}

/** 変えていない欄は null で届く。そのまま渡すと、データの置き場は今の値を残す */
function changed(value: unknown): string | null {
  return value === null ? null : text(value);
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
  if (!isUnreachable(supabase)) {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) logFailure("signOut", error);
  }
  await forgetSession();
  redirect("/");
}

type Failure = { error: "signed_out" | "failed" | "too_many" };
/** 初めて作る画面から保存したが、もう別の名前がある */
type AlreadyMade = { error: "already_made" };
/** 画面を開いた時と、入っている人が替わっている */
type Switched = { error: "switched" };
type CheckResult = Problems | Failure | Switched;

/** 打っている途中の呼び名と ID に問題が無いか（ID が使われているかを含む）。変えていない欄は null。owner は saveName と同じ */
export async function checkName(nickname: unknown, handle: unknown, owner: unknown): Promise<CheckResult> {
  const supabase = await createClient();
  const user = await whoIsIn(supabase, "checkName");
  if (user === undefined) return { error: "failed" };
  if (!user) return { error: "signed_out" };
  if (owner !== user.id) return { error: "switched" };
  const { data, error } = await supabase.rpc("check_name", {
    nickname: changed(nickname),
    handle: changed(handle),
  });
  if (tooMany(error)) {
    logFailure("checkName", error);
    return { error: "too_many" };
  }
  if (error || typeof data !== "object" || data === null) {
    logFailure("checkName", error);
    return { error: "failed" };
  }
  // 知らない形の返事は「問題なし」と見ずに、失敗と見る（保存の時と同じ倒し方）
  const result = data as Record<string, unknown>;
  const known = (v: unknown) => v === null || isProblem(v);
  if (!("nickname" in result) || !("handle" in result) || !known(result.nickname) || !known(result.handle)) {
    logFailure("checkName.answer");
    return { error: "failed" };
  }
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
  if (tooMany(error)) {
    logFailure("rollHandle", error);
    return { error: "too_many" };
  }
  if (error) {
    logFailure("rollHandle", error);
    return { error: "failed" };
  }
  if (typeof data === "string" && candidates.includes(data)) return { handle: data };
  logFailure("rollHandle.noFreeHandle");
  return { error: "failed" };
}

type SaveResult = { problems: Problems } | Failure | Switched | AlreadyMade;

/**
 * 名前を保存する。うまくいけば「わたし」へ。
 * owner は、その画面を開いた時に入っていた人。別のタブで入り直して人が替わっていたら、今の人の名前を書き換えずに断る。
 * first は、初めて作る画面からの保存か。もう別の名前があれば書き換えず、もうある事を返す。
 * 変えていない欄は null で受け、今の値を残す（古い画面からの保存で、ほかの画面で変えた欄が前の値に戻らないように）。
 */
export async function saveName(nickname: unknown, handle: unknown, owner: unknown, first: unknown): Promise<SaveResult> {
  const supabase = await createClient();
  const user = await whoIsIn(supabase, "saveName");
  if (user === undefined) return { error: "failed" };
  if (!user) return { error: "signed_out" };
  if (owner !== user.id) return { error: "switched" };

  // 作るのも直すのも、データの置き場の側の1つの関数で（断られた保存も回数に入る）
  const { data, error } = await supabase.rpc("save_name", {
    nickname: changed(nickname),
    handle: changed(handle),
    first: first === true,
  });
  if (tooMany(error)) {
    logFailure("saveName", error);
    return { error: "too_many" };
  }
  const result: unknown = data;
  if (error || typeof result !== "object" || result === null || !("problem" in result)) {
    logFailure("saveName", error);
    return { error: "failed" };
  }
  const problem = result.problem;
  if (problem === null) {
    // 「戻る」で、変える前の画面が出ないようにする
    revalidatePath("/", "layout");
    redirect("/me");
  }
  if (problem === "already_made") return { error: "already_made" };
  if (isProblem(problem)) {
    const isNickname = problem.startsWith("nickname_");
    return { problems: { nickname: isNickname ? problem : null, handle: isNickname ? null : problem } };
  }
  logFailure("saveName.answer");
  return { error: "failed" };
}
