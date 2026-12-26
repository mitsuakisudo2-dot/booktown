import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signOut } from "@/app/actions";
import { initialOf } from "@/lib/names/rules";
import { createClient, currentUser, myProfile } from "@/lib/supabase/server";

// わたし。呼び名と ID、それを変える所、ログアウト。

export const metadata: Metadata = { title: "わたし" };

export default async function MePage() {
  const supabase = await createClient();
  const user = await currentUser(supabase);
  if (!user) redirect("/");
  const profile = await myProfile(supabase, user);
  if (!profile) redirect("/name");

  return (
    <main className="page">
      <h1 className="title">わたし</h1>
      <div className="who">
        <span className="face" aria-hidden="true">
          {initialOf(profile.nickname)}
        </span>
        <div>
          <p className="nickname">{profile.nickname}</p>
          <p className="handle">@{profile.handle}</p>
        </div>
      </div>
      <div className="actions">
        <Link className="btn wide" href="/me/edit">
          呼び名と ID を変える
        </Link>
        <form action={signOut}>
          <button className="btn wide" type="submit">
            ログアウト
          </button>
        </form>
      </div>
    </main>
  );
}
