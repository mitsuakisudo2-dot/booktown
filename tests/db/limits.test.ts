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
const roll = "select public.first_free_handle($1) as h";
const eight = Array.from({ length: 8 }, (_, i) => `free_${i}_x`);

async function times(who: { id: string }, n: number, sql: string, params: unknown[] = []) {
  await db.as(who, async () => {
    for (let i = 0; i < n; i++) await db.query(sql, params);
  });
}

describe("回数の上限", () => {
  it("打っている途中の確かめは10分に200回まで。超えると「多すぎる」の印（PT429）で断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await times(a, 200, check());
      expect(await db.refused(a, check())).toEqual({ code: "PT429", message: "too_many" });
    }));

  it("サイコロの ID は別に数え、10分に30回まで。候補をいくつ聞いても1回と数える", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await times(a, 30, roll, [eight]);
      expect((await db.refused(a, roll, [eight])).code).toBe("PT429");
      // サイコロが上限でも、打っている途中の確かめは使える
      const { rows } = await db.as(a, () => db.query<{ r: unknown }>(check()));
      expect(rows[0].r).toEqual({ nickname: null, handle: null });
    }));

  it("名前を作る・変えるは10分に10回まで", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "しおり", "shiori_0");
      for (let i = 1; i < 10; i++) expect(await db.saveName(a, "しおり", `shiori_${i}`)).toBeNull();
      expect((await db.refused(a, "select public.save_name('しおり', 'shiori_x')")).code).toBe("PT429");
      const { rows } = await db.query("select handle from public.profiles where user_id = $1", [a.id]);
      expect(rows[0].handle).toBe("shiori_9");
      // 10分たてば、また変えられる
      await db.query("update private.rate_counts set window_start = now() - interval '11 minutes' where user_id = $1", [a.id]);
      expect(await db.saveName(a, "しおり", "shiori_x")).toBeNull();
    }));

  it("断られた保存も数える（保存を使って、ID が使われているかを数の上限なしに調べられない）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(b, "ふみ", "taken_one");
      for (let i = 0; i < 10; i++) expect(await db.saveName(a, "しおり", "taken_one")).toBe("handle_taken");
      expect((await db.refused(a, "select public.save_name('しおり', 'free_one')")).code).toBe("PT429");
      const { rows } = await db.query("select count(*)::int as n from public.profiles where user_id = $1", [a.id]);
      expect(rows[0].n).toBe(0);
    }));

  it("人ごとに数える（ほかの人が上限に当たっても、自分は使える）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await times(a, 200, check());
      expect((await db.refused(a, check())).code).toBe("PT429");
      const { rows } = await db.as(b, () => db.query<{ r: unknown }>(check()));
      expect(rows[0].r).toEqual({ nickname: null, handle: null });
    }));

  it("決まった時間が過ぎれば、数え直す", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await times(a, 200, check());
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
      expect((await db.refused("anon", "select private.take_turn('check')")).code).toBe("42501");
    }));

  it("上限と時間の長さは、呼ぶ側では変えられず、決めていない操作の名前は断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      expect((await db.refused(a, "select private.take_turn('check', 100000, interval '1 second')")).code).toBe("42883");
      expect(await db.refused(a, "select private.take_turn('other')")).toEqual({ code: "22023", message: "unknown_action" });
      // 管理の道でも、決めていない名前は断る
      await db.query("savepoint admin_path");
      await expect(db.query("select private.take_turn('other')")).rejects.toMatchObject({ code: "22023" });
      await db.query("rollback to savepoint admin_path");
    }));

  it("管理の道（入っている人がいない時）は数えない", () =>
    db.tx(async () => {
      for (let i = 0; i < 210; i++) await db.query(check());
      const { rows } = await db.query<{ n: string }>("select count(*) as n from private.rate_counts");
      expect(rows[0].n).toBe("0");
    }));
});

describe("場面8 アプリの住所とぶつかる ID", () => {
  it("アプリの住所に使う言葉は、ID に取れない（大文字や全角で打っても）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      for (const h of ["settings", "LOGIN", "ａｐｉ", "search", "_next", "robots"]) {
        expect(await db.saveName(a, "しおり", h), h).toBe("handle_system");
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

  it("前からの名前が、あとで足した決まりに当たっても、もう片方の欄は変えられ、確かめでも知らせない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      // 決まりを足す前に作った行のふりをする（この確かめの中だけ、書き込む前の決まりを止める）
      await db.query("alter table public.profiles disable trigger profiles_before_write");
      await db.query("insert into public.profiles (user_id, nickname, handle) values ($1, '運営', 'settings'), ($2, 'スタッフ', 'login')", [
        a.id,
        b.id,
      ]);
      await db.query("alter table public.profiles enable trigger profiles_before_write");

      const { rows } = await db.as(a, () => db.query<{ r: unknown }>("select public.check_name('運営', 'settings') as r"));
      expect(rows[0].r).toEqual({ nickname: null, handle: null });

      // 呼び名はそのまま、ID だけ変える
      expect(await db.saveName(a, "運営", "tsukiyo")).toBeNull();
      // ID はそのまま、呼び名だけ変える
      expect(await db.saveName(b, "月夜", "login")).toBeNull();
      const saved = await db.query("select nickname, handle from public.profiles where user_id = any($1) order by handle", [[a.id, b.id]]);
      expect(saved.rows).toEqual([
        { nickname: "月夜", handle: "login" },
        { nickname: "運営", handle: "tsukiyo" },
      ]);

      // 変えた欄は、今の決まりで見る（一度変えたら戻せない）
      expect(await db.saveName(a, "運営", "settings")).toBe("handle_system");
      expect(await db.saveName(b, "スタッフ", "login")).toBe("nickname_reserved");
    }));

  it("サイコロの候補にあっても、使えない ID と使われている ID は飛ばす", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(b, "ふみ", "taken_one");
      const { rows } = await db.as(a, () => db.query<{ h: string | null }>(roll, [["login", "taken_one", "ab", "free_one"]]));
      expect(rows[0].h).toBe("free_one");
    }));

  it("サイコロの候補は8個まで。多すぎる時と、使える物が無い時は何も返さない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const nine = Array.from({ length: 9 }, (_, i) => `free_${i}_y`);
      const { rows } = await db.as(a, () =>
        db.query<{ x: string | null; y: string | null; z: string | null }>(
          "select public.first_free_handle($1) as x, public.first_free_handle($2) as y, public.first_free_handle($3) as z",
          [nine, ["login", "ab"], eight],
        ),
      );
      expect(rows[0]).toEqual({ x: null, y: null, z: "free_0_x" });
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
      expect(await db.saveName(a, "あ".repeat(201), "abc")).toBe("nickname_long");
      expect(await db.saveName(a, "しおり", "!".repeat(201))).toBe("handle_long");
    }));

  it("とても長い字を確かめに送っても、200字で切ってから見る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const huge = "あ".repeat(100_000);
      const { rows } = await db.as(a, () => db.query<{ r: { nickname: string } }>("select public.check_name($1, 'abc') as r", [huge]));
      expect(rows[0].r.nickname).toBe("nickname_long");
    }));
});

describe("「だれとして」の後片付け", () => {
  it("確かめの道具は、その人として動かした後に「だれとして」を消す", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.as(a, () => db.query(check()));
      const { rows } = await db.query<{ uid: string | null }>("select auth.uid() as uid");
      expect(rows[0].uid).toBeNull();
    }));
});
