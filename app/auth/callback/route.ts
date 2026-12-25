import { NextResponse, type NextRequest } from "next/server";
import { logFailure } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

// Google から戻ってきた所。合言葉（code）をログインの印に替えて、「わたし」へ送る。
// 戻り先は固定にし、住所の中の行き先は使わない（よその場所へ飛ばされないように）。

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // ログインの印を付ける返事なので、途中のどこにも保存させない
  const to = (path: string) => {
    const response = NextResponse.redirect(new URL(path, request.nextUrl.origin));
    response.headers.set("Cache-Control", "private, no-cache, no-store, max-age=0, must-revalidate");
    return response;
  };

  if (params.get("error_code") === "signup_disabled") {
    logFailure("callback.provider", { code: "signup_disabled" });
    return to("/?e=invite");
  }
  if (params.has("error")) {
    // 届いた文は記録に写さない。符号の形をしている時だけ、その種類を残す
    logFailure("callback.provider", { code: params.get("error_code") ?? params.get("error") });
    return to("/?e=failed");
  }

  const code = params.get("code");
  if (!code) {
    logFailure("callback.noCode");
    return to("/?e=failed");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    logFailure("callback.exchange", error);
    return to("/?e=failed");
  }
  return to("/me");
}
