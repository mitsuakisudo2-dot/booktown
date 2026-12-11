"use client";

// 画面を作る途中で失敗した時（Supabase に届かない時など）。もう一度試せるようにする。
export default function ErrorPage() {
  return (
    <main className="entry">
      <h1 className="brand">BookTown</h1>
      <p className="note">うまく読み込めませんでした</p>
      <button className="btn" type="button" onClick={() => window.location.reload()}>
        もう一度読み込む
      </button>
    </main>
  );
}
