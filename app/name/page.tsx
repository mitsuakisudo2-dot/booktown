import type { Metadata } from "next";
import { redirect } from "next/navigation";
import NameForm from "@/components/NameForm";
import { createClient, currentUser, myProfile } from "@/lib/supabase/server";

// 名前を作る（初めて入った時だけ）。作り終えるまでは、何度入り直してもここに来る。

export const metadata: Metadata = { title: "名前を作る" };

export default async function NamePage() {
  const supabase = await createClient();
  const user = await currentUser(supabase);
  if (!user) redirect("/");
  if (await myProfile(supabase, user)) redirect("/me");

  return (
    <main className="page">
      <h1 className="title">名前を作る</h1>
      <p className="lead">どちらも、あとで変えられます</p>
      <NameForm submitLabel="はじめる" owner={user.id} />
    </main>
  );
}
