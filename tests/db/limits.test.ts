import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "./db";

// 回数の上限、アプリの住所とぶつかる ID、長さを先に見る事を、データの置き場の側で確かめる。

let db: Db;
beforeAll(async () => {
  db = await Db.open();
});
afterAll(async () => {
  await db.close();
});

const check = (handle = "abc") => `select public.check_name('しおり', '${handle}') as r`;

describe("回数の上限", () => {
  it("打っている途中の確かめは10分に60回まで。超えると「多すぎる」の印（PT429）で断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.as(a, async () => {
        for (let i = 0; i < 60; i++) await db.query(check());
      });
      const r = await db.refused(a, check());
      expect(r).toEqual({ code: "PT429", message: "too_many" });
    }));

  it("サイコロの ID も同じ数に入り、候補をいくつ聞いても1回と数える", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const many = Array.from({ length: 10 }, (_, i) => `free_${i}_x`);
      await db.as(a, async () => {
        for (let i = 0; i < 30; i++) await db.query(check());
        for (let i = 0; i < 30; i++) await db.query("select public.first_free_handle($1)", [many]);
      });
      expect((await db.refused(a, "select public.first_free_handle($1)", [many])).code).toBe("PT429");
    }));

  it("名前を作る・変えるは1時間に20回まで", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "しおり", "shiori_0");
      await db.as(a, async () => {
        for (let i = 1; i < 20; i++) await db.query("update public.profiles set handle = $1", [`shiori_${i}`]);
      });
      const r = await db.refused(a, "update public.profiles set handle = 'shiori_x'");
      expect(r.code).toBe("PT429");
      const { rows } = await db.query("select handle from public.profiles where user_id = $1", [a.id]);
      expect(rows[0].handle).toBe("shiori_19");
    }));

  it("人ごとに数える（ほかの人が上限に当たっても、自分は使える）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.as(a, async () => {
        for (let i = 0; i < 60; i++) await db.query(check());
      });
      expect((await db.refused(a, check())).code).toBe("PT429");
      const { rows } = await db.as(b, () => db.query<{ r: unknown }>(check()));
      expect(rows[0].r).toEqual({ nickname: null, handle: null });
    }));

  it("決まった時間が過ぎれば、数え直す", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.as(a, async () => {
        for (let i = 0; i < 60; i++) await db.query(check());
      });
      await db.query("update private.rate_counts set window_start = now() - interval '11 minutes' where user_id = $1", [a.id]);
      const { rows } = await db.as(a, () => db.query<{ r: unknown }>(check()));
      expect(rows[0].r).toEqual({ nickname: null, handle: null });
    }));

  it("数えている表は、入っている人にも入っていない人にも読めず、書けない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      for (const who of ["anon", a] as const) {
        expect((await db.refused(who, "select * from private.rate_counts")).code).toBe("42501");
        expect((await db.refused(who, "delete from private.rate_counts")).code).toBe("42501");
      }
      // 入っていない人は、数える関数そのものを呼べない
      expect((await db.refused("anon", "select private.take_turn('check', 60, interval '10 minutes')")).code).toBe("42501");
    }));

  it("管理の道（入っている人がいない時）は数えない", () =>
    db.tx(async () => {
      for (let i = 0; i < 70; i++) await db.query(check());
      const { rows } = await db.query<{ n: string }>("select count(*) as n from private.rate_counts");
      expect(rows[0].n).toBe("0");
    }));
});

describe("場面8 アプリの住所とぶつかる ID", () => {
  it("アプリの住所に使う言葉は、ID に取れない（大文字や全角で打っても）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      for (const h of ["settings", "LOGIN", "ａｐｉ", "search"]) {
        const r = await db.refused(a, "insert into public.profiles (nickname, handle) values ('しおり', $1)", [h]);
        expect(r, h).toEqual({ code: "23514", message: "handle_system" });
        const { rows } = await db.as(a, () => db.query<{ r: { handle: string } }>(check(h)));
        expect(rows[0].r.handle, h).toBe("handle_system");
      }
    }));

  it("その言葉を含むだけの ID は取れる", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const { rows } = await db.createName(a, "しおり", "settings_fan");
      expect(rows[0].handle).toBe("settings_fan");
    }));

  it("サイコロの候補にあっても、使えない ID と使われている ID は飛ばす", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(b, "ふみ", "taken_one");
      const { rows } = await db.as(a, () =>
        db.query<{ h: string | null }>("select public.first_free_handle($1) as h", [["login", "taken_one", "ab", "free_one"]]),
      );
      expect(rows[0].h).toBe("free_one");
    }));

  it("サイコロの候補は10個まで。多すぎる時と、使える物が無い時は何も返さない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const eleven = Array.from({ length: 11 }, (_, i) => `free_${i}_y`);
      const { rows } = await db.as(a, () =>
        db.query<{ x: string | null; y: string | null }>(
          "select public.first_free_handle($1) as x, public.first_free_handle($2) as y",
          [eleven, ["login", "ab"]],
        ),
      );
      expect(rows[0]).toEqual({ x: null, y: null });
    }));

  it("入っていない人はサイコロの ID を聞けない", () =>
    db.tx(async () => {
      expect((await db.refused("anon", "select public.first_free_handle(array['abc'])")).code).toBe("42501");
    }));
});

describe("場面2 とても長い字は、整える前に断る", () => {
  it("200字を超える呼び名と ID は、すぐに長すぎると断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const long = "あ".repeat(201);
      expect(await db.refused(a, "insert into public.profiles (nickname, handle) values ($1, 'abc')", [long])).toEqual({
        code: "23514",
        message: "nickname_long",
      });
      expect(await db.refused(a, "insert into public.profiles (nickname, handle) values ('しおり', $1)", ["!".repeat(201)])).toEqual({
        code: "23514",
        message: "handle_long",
      });
    }));

  it("とても長い字を確かめに送っても、200字で切ってから見る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const huge = "あ".repeat(100_000);
      const { rows } = await db.as(a, () => db.query<{ r: { nickname: string } }>("select public.check_name($1, 'abc') as r", [huge]));
      expect(rows[0].r.nickname).toBe("nickname_long");
    }));
});
