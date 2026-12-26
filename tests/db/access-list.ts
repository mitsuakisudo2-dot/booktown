import { readdirSync, readFileSync } from "node:fs";
import type { Db } from "./db";

// 「だれが読めて、だれが書けるか」の一覧（docs/機能/*.md の「データの中身」）を読み、本物の置き場と見比べる道具。

const DOCS = new URL("../../docs/機能/", import.meta.url);

const READERS = ["なし", "本人", "入っている人", "全員"] as const;
const WRITERS = ["なし", "本人"] as const;
const CALLERS = ["入っている人", "全員"] as const;

export type Table = { name: string; read: (typeof READERS)[number]; write: (typeof WRITERS)[number]; through: string[] };
export type Entrance = { name: string; call: (typeof CALLERS)[number] };
export type AccessList = { tables: Table[]; entrances: Entrance[] };

function word<T extends string>(cell: string, words: readonly T[], where: string): T {
  const found = words.find((w) => cell === w || cell.startsWith(`${w}（`));
  if (!found) throw new Error(`一覧の「${cell}」が分からない（${where}）。使える言葉：${words.join("・")}`);
  return found;
}

/** 頭の行が合う表の、中身の行を取り出す */
function rowsUnder(markdown: string, header: string): string[][] {
  const lines = markdown.split("\n");
  const rows: string[][] = [];
  lines.forEach((line, i) => {
    if (!line.startsWith(header)) return;
    for (let j = i + 2; lines[j]?.startsWith("|"); j++) {
      rows.push(lines[j].split("|").slice(1, -1).map((cell) => cell.trim()));
    }
  });
  return rows;
}

const code = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

export function parseAccessList(markdown: string): AccessList {
  return {
    tables: rowsUnder(markdown, "| データ | 置き場 | 読める人 | 書ける人 |").map(([, place, read, write]) => {
      const [name] = code(place);
      if (!name) throw new Error(`一覧の置き場「${place}」に名前が無い`);
      return { name, read: word(read, READERS, name), write: word(write, WRITERS, name), through: code(write) };
    }),
    entrances: rowsUnder(markdown, "| 入口 | 呼べる人 |").map(([entrance, call]) => {
      const [name] = code(entrance);
      if (!name) throw new Error(`一覧の入口「${entrance}」に名前が無い`);
      return { name, call: word(call, CALLERS, name) };
    }),
  };
}

export function readAccessList(): AccessList {
  const lists = readdirSync(DOCS)
    .filter((file) => file.endsWith(".md"))
    .map((file) => parseAccessList(readFileSync(new URL(encodeURIComponent(file), DOCS), "utf8")));
  return { tables: lists.flatMap((l) => l.tables), entrances: lists.flatMap((l) => l.entrances) };
}

// Supabase が自分で持っている所。ここの中の表は一覧に書かなくてよい（決まりが足されたかは、下で別に見る）
const SUPABASE_OWN = [
  "_realtime",
  "auth",
  "extensions",
  "graphql",
  "graphql_public",
  "information_schema",
  "net",
  "pgbouncer",
  "realtime",
  "storage",
  "supabase_functions",
  "supabase_migrations",
  "vault",
];

// 「本人」の決まりは、この形だけを通す（列の名前は、だれの物かを持つ user_id）
const OWN_ROW = "(( SELECT auth.uid() AS uid) = user_id)";

/** 一覧と本物の違い。1つも無ければ空 */
export async function differences(db: Db, list: AccessList): Promise<string[]> {
  const found: string[] = [];
  const twice = (names: string[]) => [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  for (const name of twice([...list.tables, ...list.entrances].map((x) => x.name))) found.push(`${name}：一覧に2回書いてある`);
  const listed = new Map(list.tables.map((t) => [t.name, t]));

  // ── 表とビュー ──
  const { rows: relations } = await db.query<{ name: string; kind: string; rls: boolean; invoker: boolean; own: boolean }>(
    `select n.nspname || '.' || c.relname as name, c.relkind as kind, c.relrowsecurity as rls,
            coalesce('security_invoker=true' = any (c.reloptions) or 'security_invoker=on' = any (c.reloptions), false) as invoker,
            n.nspname = any ($1) as own
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname !~ '^pg_'
       and (n.nspname <> all ($1) or n.nspname || '.' || c.relname = any ($2))
     order by 1`,
    [SUPABASE_OWN, [...listed.keys()]],
  );
  const { rows: grants } = await db.query<{ name: string; role: string; privilege: string }>(
    `select n.nspname || '.' || c.relname as name, r.role, p.privilege
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     cross join unnest(array['anon', 'authenticated']) as r (role)
     cross join unnest(array['select', 'insert', 'update', 'references', 'delete', 'truncate', 'trigger']) as p (privilege)
     where n.nspname || '.' || c.relname = any ($1)
       and has_schema_privilege(r.role, n.oid, 'usage')
       and case when p.privilege in ('delete', 'truncate', 'trigger') then has_table_privilege(r.role, c.oid, p.privilege)
                else has_any_column_privilege(r.role, c.oid, p.privilege) end`,
    [relations.map((r) => r.name)],
  );
  const { rows: policies } = await db.query<{ name: string; policy: string; cmd: string; roles: string; qual: string | null }>(
    `select schemaname || '.' || tablename as name, policyname as policy, cmd, array_to_string(roles, ',') as roles, qual from pg_policies`,
  );

  for (const name of listed.keys()) if (!relations.some((r) => r.name === name)) found.push(`${name}：一覧にあるのに、置き場に無い`);
  for (const p of policies) if (!listed.has(p.name)) found.push(`${p.name}：一覧に無い所に、決まり（${p.policy}）がある`);

  for (const relation of relations) {
    const { name } = relation;
    const table = listed.get(name);
    if (!table) {
      found.push(`${name}：置き場にあるのに、一覧に無い`);
      continue;
    }
    const isTable = relation.kind === "r" || relation.kind === "p";
    const can = (role: string, privilege: string) =>
      grants.some((g) => g.name === name && g.role === role && g.privilege === privilege);

    // 読む
    const readers = { なし: [], 本人: ["authenticated"], 入っている人: ["authenticated"], 全員: ["anon", "authenticated"] }[table.read];
    for (const role of ["anon", "authenticated"]) {
      if (can(role, "select") !== readers.includes(role as never)) {
        found.push(`${name}：読める人が「${table.read}」と違う（${role} が読め${can(role, "select") ? "る" : "ない"}）`);
      }
    }
    // 直に書く道は開けない。書くのは、いつも入口の関数から
    for (const role of ["anon", "authenticated"]) {
      for (const privilege of ["insert", "update", "delete", "truncate", "references", "trigger"]) {
        if (can(role, privilege)) found.push(`${name}：直に書ける（${role} に ${privilege} の許しがある）`);
      }
    }
    if (table.write !== "なし" && table.through.length === 0) found.push(`${name}：書ける人がいるのに、どの入口から書くかが一覧に無い`);
    for (const entrance of table.through) {
      if (!list.entrances.some((e) => e.name === entrance)) found.push(`${name}：書く入口（${entrance}）が、入口の一覧に無い`);
    }

    // 決まりの中身
    const mine = policies.filter((p) => p.name === name);
    if (relation.kind === "v" && !relation.invoker) found.push(`${name}：元の表の決まりを飛び越えるビューになっている`);
    if (!isTable && relation.kind !== "v" && table.read !== "なし") found.push(`${name}：決まりを付けられない形なのに、読める人がいる`);
    if (isTable && !relation.rls && (readers.length > 0 || !relation.own)) found.push(`${name}：行ごとの決まり（RLS）が付いていない`);
    for (const p of mine) {
      const expected =
        table.read !== "なし" &&
        p.cmd === "SELECT" &&
        p.roles === readers.join(",") &&
        p.qual === (table.read === "本人" ? OWN_ROW : "true");
      if (!expected) found.push(`${name}：決まり（${p.policy}）の中身が「${table.read}」と違う（${p.cmd} ${p.roles} ${p.qual}）`);
    }
  }

  // ── 入口の関数 ──
  const { rows: functions } = await db.query<{ name: string; anon: boolean; authenticated: boolean }>(
    `select p.proname as name, has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as authenticated
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`,
  );
  const callable = functions.filter((f) => f.anon || f.authenticated);
  for (const name of twice(callable.map((f) => f.name))) found.push(`${name}：同じ名前で、受け取る物の違う入口が2つ以上ある`);
  for (const f of callable) {
    const entrance = list.entrances.find((e) => e.name === f.name);
    if (!entrance) found.push(`${f.name}：呼べるのに、入口の一覧に無い`);
    else if (f.anon !== (entrance.call === "全員")) found.push(`${f.name}：呼べる人が「${entrance.call}」と違う`);
  }
  for (const e of list.entrances) if (!callable.some((f) => f.name === e.name)) found.push(`${e.name}：入口の一覧にあるのに、呼べない`);

  // ── まだ使っていない道（写真の置き場、書き換えをすぐ届ける仕組み） ──
  const { rows: live } = await db.query<{ name: string }>("select schemaname || '.' || tablename as name from pg_publication_tables");
  for (const l of live) found.push(`${l.name}：書き換えを届ける仕組みに入っている`);
  const { rows: buckets } = await db.query<{ id: string }>("select id from storage.buckets");
  for (const b of buckets) found.push(`${b.id}：写真などの置き場があるのに、一覧で決めていない`);

  return found;
}
