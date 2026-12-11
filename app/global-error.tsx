"use client";

import "./globals.css";

// 一番外側の枠ごと失敗した時。外側の枠の代わりに、html と body もここで作る。
export default function GlobalError() {
  return (
    <html lang="ja">
      <body>
        <main className="entry">
          <h1 className="brand">BookTown</h1>
          <p className="note">うまく読み込めませんでした</p>
          <button className="btn" type="button" onClick={() => window.location.reload()}>
            もう一度読み込む
          </button>
        </main>
      </body>
    </html>
  );
}
