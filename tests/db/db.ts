import pg from "pg";

// データの置き場の確かめで使う道具。
// 手元の Supabase（supabase start）の Postgres につなぐ。別の所なら DATABASE_URL で渡す。

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

// 人を足したり守りを試したりするので、手元の置き場にしか繋がない
if (!["127.0.0.1", "localhost"].includes(new URL(DATABASE_URL).hostname)) {
  throw new Error("表の確かめは、手元の置き場にだけ繋ぎます");
}

export type Who = { id: string } | "anon";

export class Db {
  constructor(readonly client: pg.Client) {}

  static async open(): Promise<Db> {
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    return new Db(client);
  }

  async close() {
    await this.client.end();
  }

  query<R extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
    return this.client.query<R>(sql, params);
  }

  /** 確かめ1つ分。終わったら全部取り消す */
  async tx(fn: () => Promise<void>) {
    await this.query("begin");
    try {
      await fn();
    } finally {
      await this.query("rollback");
    }
  }

  /** ログインの名簿に人を足す（管理画面で作るのと同じ所） */
  async newUser(): Promise<{ id: string }> {
    const { rows } = await this.query<{ id: string }>(
      "insert into auth.users (id, email) values (gen_random_uuid(), 'u' || floor(random() * 1e9)::text || '@example.com') returning id",
    );
    return rows[0];
  }

  /** その人として（アプリや API から来たのと同じ立場で）動かす */
  async as<T>(who: Who, fn: () => Promise<T>): Promise<T> {
    await this.query("savepoint as_user");
    if (who === "anon") {
      await this.query("set local role anon");
      await this.query("select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true)");
    } else {
      await this.query("set local role authenticated");
      await this.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: who.id, role: "authenticated" }),
      ]);
    }
    try {
      const result = await fn();
      await this.query("reset role");
      // 終わったら「だれとして」も消す（次の操作が、この人のまま数えられないように）
      await this.query("select set_config('request.jwt.claims', '', true)");
      await this.query("release savepoint as_user");
      return result;
    } catch (e) {
      await this.query("rollback to savepoint as_user");
      await this.query("reset role");
      throw e;
    }
  }

  /** 断られるはずの操作。断られた理由（Postgres のコードと文）を返す */
  async refused(who: Who, sql: string, params: unknown[] = []): Promise<{ code: string; message: string }> {
    try {
      await this.as(who, () => this.query(sql, params));
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return { code: err.code ?? "", message: err.message ?? "" };
    }
    throw new Error(`断られるはずが通った：${sql}`);
  }

  /** アプリと同じ道（保存の関数）で名前を保存する。問題の名前を返す（保存できたら null） */
  async saveName(who: { id: string }, nickname: string, handle: string): Promise<string | null> {
    const { rows } = await this.as(who, () =>
      this.query<{ r: { problem: string | null } }>("select public.save_name($1, $2) as r", [nickname, handle]),
    );
    return rows[0].r.problem;
  }

  /** 保存できるはずの名前を保存し、保存した行を返す */
  async createName(who: { id: string }, nickname: string, handle: string) {
    const problem = await this.saveName(who, nickname, handle);
    if (problem !== null) throw new Error(`保存できるはずが断られた：${problem}`);
    return this.as(who, () =>
      this.query<{ nickname: string; handle: string }>("select nickname, handle from public.profiles where user_id = $1", [who.id]),
    );
  }

  /** 回数の数を空ける（同じ人で多くの場面を試す時に、回数の上限に当たらないように） */
  async resetTurns(who: { id: string }) {
    await this.query("delete from private.rate_counts where user_id = $1", [who.id]);
  }
}
