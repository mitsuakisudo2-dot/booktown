"use client";

import { signOut } from "@/app/actions";

// 画面を作る途中で失敗した時（Supabase に届かない時など）。もう一度試せるようにし、
// 失敗が続いても出られるよう、この端末から出て入口へ戻る道も置く。
export default function ErrorPage() {
  return (
    <main className="entry">
      <h1 className="brand">BookTown</h1>
      <p className="note" role="alert">
        うまく読み込めませんでした
      </p>
      <button className="btn" type="button" onClick={() => window.location.reload()}>
        もう一度読み込む
      </button>
      <form action={signOut}>
        <button className="quiet" type="submit">
          ログアウトして入口へ
        </button>
      </form>
    </main>
  );
}
