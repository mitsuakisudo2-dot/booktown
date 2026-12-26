import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { differences, parseAccessList, readAccessList, type Table } from "./access-list";
import { Db } from "./db";

// 「だれが読めて、だれが書けるか」の一覧（docs/機能/*.md の「データの中身」）と、このリポジトリから組み立てた置き場が同じかを見る。

const list = readAccessList();

let db: Db;
beforeAll(async () => {
  db = await Db.open();
});
afterAll(async () => {
  await db.close();
});

/** その表に、その人の行を1つ作る。「本人」が読む表を一覧に足したら、ここにも足す */
const makeRow: Record<string, (who: { id: string }) => Promise<unknown>> = {
  "public.profiles": (who) => db.createName(who, "しおり", `u_${who.id.slice(0, 8)}`),
};

describe("だれが読めて書けるかの一覧", () => {
  it("一覧と、本物の置き場が同じ", () =>
    db.tx(async () => {
      expect(list.tables.length).toBeGreaterThan(0);
      expect(list.entrances.length).toBeGreaterThan(0);
      expect(await differences(db, list)).toEqual([]);
    }));

  it.each(list.tables.filter((t) => t.read === "本人"))("$name は、2人で試しても自分の行だけが読める", ({ name }) =>
    db.tx(async () => {
      const make = makeRow[name];
      expect(make, `${name} の行の作り方が、この確かめに無い`).toBeDefined();
      const a = await db.newUser();
      const b = await db.newUser();
      await make(a);
      await make(b);
      for (const who of [a, b]) {
        const { rows } = await db.as(who, () => db.query<{ user_id: string }>(`select user_id from ${name}`));
        expect(rows).toEqual([{ user_id: who.id }]);
      }
      expect((await db.refused("anon", `select user_id from ${name}`)).code).toBe("42501");
    }),
  );
});

// 見張りそのものが働いているか：わざとゆるくして、見つかる事を見る（この確かめの中だけで、終わったら全部戻す）
describe("一覧との見比べは、ゆるくした所を見つける", () => {
  const cases: [string, string, string][] = [
    [
      "決まりはあるのに、中身が「入っている人なら全員」",
      "alter policy profiles_select_own on public.profiles using (true)",
      "public.profiles：決まり（profiles_select_own）の中身が「本人」と違う",
    ],
    [
      "本人の決まりに、別の決まりを足した",
      "create policy extra on public.profiles for select to authenticated using (nickname = 'しおり')",
      "public.profiles：決まり（extra）の中身が「本人」と違う",
    ],
    ["決まりを外した", "alter table public.profiles disable row level security", "public.profiles：行ごとの決まり（RLS）が付いていない"],
    ["1つの列だけ直に書けるようにした", "grant update (nickname) on public.profiles to authenticated", "public.profiles：直に書ける"],
    ["入っていない人に読む許しを足した", "grant select (handle) on public.profiles to anon", "public.profiles：読める人が「本人」と違う"],
    ["中で使う表を読めるようにした", "grant select on private.rate_counts to authenticated", "private.rate_counts：読める人が「なし」と違う"],
    ["一覧に書かずに、表を足した", "create table public.memos (user_id uuid)", "public.memos：置き場にあるのに、一覧に無い"],
    ["一覧に書かずに、別の区画に表を足した", "create schema extra create table memos (user_id uuid)", "extra.memos：置き場にあるのに、一覧に無い"],
    ["一覧に書かずに、ビューを足した", "create view public.names as select handle from public.profiles", "public.names：置き場にあるのに、一覧に無い"],
    [
      "一覧に書かずに、入口を足した",
      "create function public.peek() returns bigint language sql security definer set search_path = '' as 'select count(*) from public.profiles'",
      "peek：呼べるのに、入口の一覧に無い",
    ],
    [
      "同じ名前で、受け取る物の違う入口を足した",
      "create function public.save_name(uid uuid, nickname text, handle text) returns void language sql as ''",
      "save_name：同じ名前で、受け取る物の違う入口が2つ以上ある",
    ],
    ["入口を、入っていない人にも開けた", "grant execute on function public.check_name(text, text) to anon", "check_name：呼べる人が「入っている人」と違う"],
    ["書き換えを届ける仕組みに入れた", "alter publication supabase_realtime add table public.profiles", "public.profiles：書き換えを届ける仕組みに入っている"],
  ];

  it.each(cases)("%s", (_, sql, message) =>
    db.tx(async () => {
      await db.query(sql);
      expect((await differences(db, list)).join("\n")).toContain(message);
    }),
  );

  it("一覧に書いても、元の表の決まりを飛び越えるビューは通さない", () =>
    db.tx(async () => {
      await db.query("create view public.names as select user_id, handle from public.profiles");
      await db.query("revoke all on public.names from anon, authenticated");
      await db.query("grant select on public.names to authenticated");
      const names: Table = { name: "public.names", read: "本人", write: "なし", through: [] };
      const withView = { ...list, tables: [...list.tables, names] };
      expect(await differences(db, withView)).toEqual(["public.names：元の表の決まりを飛び越えるビューになっている"]);
      await db.query("alter view public.names set (security_invoker = true)");
      expect(await differences(db, withView)).toEqual([]);
    }));

  it("一覧に同じ物を2回書いたら、中身が違っても同じでも止める", () =>
    db.tx(async () => {
      const again: Table = { name: "private.rate_counts", read: "本人", write: "なし", through: [] };
      expect(await differences(db, { ...list, tables: [again, ...list.tables] })).toContain("private.rate_counts：一覧に2回書いてある");
      expect(await differences(db, { ...list, entrances: [...list.entrances, list.entrances[0]] })).toEqual([
        `${list.entrances[0].name}：一覧に2回書いてある`,
      ]);
    }));

  it("一覧にあるのに本物に無い物と、分からない言葉も見つける", () =>
    db.tx(async () => {
      const gone: Table = { name: "public.gone", read: "なし", write: "なし", through: [] };
      expect(await differences(db, { ...list, tables: [...list.tables, gone] })).toEqual(["public.gone：一覧にあるのに、置き場に無い"]);
      const table = (read: string) => `| データ | 置き場 | 読める人 | 書ける人 |\n|---|---|---|---|\n| x | \`public.x\` | ${read} | なし |`;
      expect(parseAccessList(table("本人（管理画面を除く）")).tables[0].read).toBe("本人");
      expect(() => parseAccessList(table("友だち"))).toThrow("分からない");
    }));
});
