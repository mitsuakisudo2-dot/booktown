import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInWithGoogle } from "@/app/actions";
import { logFailure } from "@/lib/log";
import { createClient, currentUser, myProfile } from "@/lib/supabase/server";

// 入口。入っていれば、名前があるかで「わたし」か「名前を作る」へ送る。

// アプリの中の画面（; wv) は Android のアプリの中の画面の印）
const IN_APP = /(\bLine\/|FBAN|FBAV|Instagram|Twitter|KAKAOTALK|MicroMessenger|BytedanceWebview|musical_ly|; wv\))/;
const IN_LINE = /\bLine\//;
// iPhone のアプリの中の画面（Gmail・Slack など）は、Safari の版の印（Safari/数字）が無い
const IOS_WEBVIEW = /\b(iPhone|iPad|iPod)\b/;
const SAFARI_VERSION = /\bSafari\/\d/;

export default async function EntryPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<"e" | "error" | "error_code" | "code", string | string[]>>>;
}) {
  const supabase = await createClient();
  const user = await currentUser(supabase);
  if (user) redirect((await myProfile(supabase, user)) ? "/me" : "/name");

  // error と code は、Supabase が /auth/callback を通さず入口へ直に戻した時に付く
  // （ログインの途中の印が切れた・壊れた、戻り先が管理画面の一覧に無い、など）
  const { e, error, error_code, code } = await searchParams;
  const returned = error !== undefined || error_code !== undefined || code !== undefined;
  if (returned) logFailure("entry.returned", { code: error_code ?? error ?? "code_at_entry" });
  if (error_code === "signup_disabled") redirect("/?e=invite");
  // LINE などのアプリの中の画面では、Google がログインを断る（Google の決まり）。先に知らせる
  const userAgent = (await headers()).get("user-agent") ?? "";
  const inApp = IN_APP.test(userAgent) || (IOS_WEBVIEW.test(userAgent) && !SAFARI_VERSION.test(userAgent));
  // LINE は、住所に openExternalBrowser=1 を付けると、外のブラウザで開く（LINE の公式の決まり）
  const inLine = IN_LINE.test(userAgent);

  // 招いていない人には、登録済みかどうかを言わずに、これだけを出す
  if (e === "invite") {
    return (
      <main className="entry">
        <h1 className="brand">BookTown</h1>
        <p className="note">いまは招待した人だけが入れます</p>
        <Link className="btn" href="/">
          戻る
        </Link>
      </main>
    );
  }

  return (
    <main className="entry">
      <h1 className="brand">BookTown</h1>
      {/* 押す前に読めるよう、ボタンより上に置く。言葉の途中で折れないよう、空白は折らない空白にし、読点と句点の後で折る */}
      {inApp && (
        <p className="reason" role="note">
          {inLine ? (
            <>
              LINE の中の画面では、<wbr />Google&nbsp;で入れない事があります
            </>
          ) : (
            <>
              アプリの中の画面では、<wbr />Google&nbsp;で入れない事があります。<wbr />Safari&nbsp;や&nbsp;Chrome&nbsp;で開いてください
            </>
          )}
        </p>
      )}
      {inLine && (
        // LINE が住所の印を見るのは、ページを読み込み直した時だけなので、ふつうのリンクにする。
        // LINE の中では、こちらの方が入れる見込みが高いので、主なボタンにする
        // eslint-disable-next-line @next/next/no-html-link-for-pages
        <a className="btn fill" href="/?openExternalBrowser=1">
          Safari や Chrome で開く
        </a>
      )}
      <form action={signInWithGoogle}>
        <button className={inLine ? "btn" : "btn fill"} type="submit">
          Google で入る
        </button>
      </form>
      {(e === "failed" || returned) && (
        <p className="error" role="alert">
          うまく入れませんでした。<wbr />もう一度お試しください
        </p>
      )}
      {e === "expired" && (
        <p className="error" role="alert">
          ログインが切れました。<wbr />もう一度入ってください
        </p>
      )}
    </main>
  );
}
