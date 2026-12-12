import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInWithGoogle } from "@/app/actions";
import { createClient, currentUser, myProfile } from "@/lib/supabase/server";

// 入口。入っていれば、名前があるかで「わたし」か「名前を作る」へ送る。

// アプリの中の画面（; wv) は Android のアプリの中の画面の印）
const IN_APP = /(\bLine\/|FBAN|FBAV|Instagram|Twitter|KAKAOTALK|MicroMessenger|BytedanceWebview|musical_ly|; wv\))/;
const IN_LINE = /\bLine\//;

export default async function EntryPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string | string[] }>;
}) {
  const supabase = await createClient();
  const user = await currentUser(supabase);
  if (user) redirect((await myProfile(supabase, user)) ? "/me" : "/name");

  const { e } = await searchParams;
  // LINE などのアプリの中の画面では、Google がログインを断る（Google の決まり）。先に知らせる
  const userAgent = (await headers()).get("user-agent") ?? "";
  const inApp = IN_APP.test(userAgent);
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
      <form action={signInWithGoogle}>
        <button className="btn fill" type="submit">
          Google で入る
        </button>
      </form>
      {e === "failed" && (
        <p className="error" role="alert">
          うまく入れませんでした。<wbr />もう一度お試しください
        </p>
      )}
      {inApp && (
        <p className="reason" role="note">
          アプリの中の画面では、Google で入れない事があります。<wbr />Safari や Chrome で開いてください
        </p>
      )}
      {inLine && (
        // LINE が住所の印を見るのは、ページを読み込み直した時だけなので、ふつうのリンクにする
        // eslint-disable-next-line @next/next/no-html-link-for-pages
        <a className="btn" href="/?openExternalBrowser=1">
          Safari や Chrome で開く
        </a>
      )}
      {e === "expired" && (
        <p className="error" role="alert">
          ログインが切れました。<wbr />もう一度入ってください
        </p>
      )}
    </main>
  );
}
