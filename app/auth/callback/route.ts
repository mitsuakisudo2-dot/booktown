import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Google から戻ってきた所。合言葉（code）をログインの印に替えて、「わたし」へ送る。
// 戻り先は固定にし、住所の中の行き先は使わない（よその場所へ飛ばされないように）。

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const to = (path: string) => NextResponse.redirect(new URL(path, request.nextUrl.origin));

  if (params.get("error_code") === "signup_disabled") return to("/?e=invite");
  if (params.has("error")) return to("/?e=failed");

  const code = params.get("code");
  if (!code) return to("/?e=failed");

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return to("/?e=failed");
  return to("/me");
}
