import Link from "next/link";

export default function NotFound() {
  return (
    <main className="entry">
      <h1 className="brand">BookTown</h1>
      <p className="note">このページは見つかりませんでした</p>
      <Link className="btn" href="/">
        入口へ
      </Link>
    </main>
  );
}
