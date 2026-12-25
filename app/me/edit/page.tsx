import Link from "next/link";
import { redirect } from "next/navigation";
import NameForm from "@/components/NameForm";
import { createClient, currentUser, myProfile } from "@/lib/supabase/server";

// 呼び名と ID を変える。欄には今の名前が入った状態で始まる。

export default async function EditNamePage() {
  const supabase = await createClient();
  const user = await currentUser(supabase);
  if (!user) redirect("/");
  const profile = await myProfile(supabase, user);
  if (!profile) redirect("/name");

  return (
    <main className="page">
      <Link className="back" href="/me" aria-label="わたしに戻る">
        ‹
      </Link>
      <h1 className="title">呼び名と ID を変える</h1>
      <NameForm submitLabel="変える" owner={user.id} initial={profile} />
    </main>
  );
}
