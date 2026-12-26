import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOKS, MOODS } from "@/lib/names/dice";
import { cleanNickname, handleProblem, nicknameProblem, normalizeHandle } from "@/lib/names/rules";
import { Db } from "./db";

// 名前の表の決まりを、データの置き場の側で確かめる。
// アプリを通さずに来ても（API に直に来ても）断られるかを、2人の立場で攻めて見る。

const cp = (...codes: number[]) => String.fromCodePoint(...codes);

let db: Db;
beforeAll(async () => {
  db = await Db.open();
});
afterAll(async () => {
  await db.close();
});

describe("場面1 ID は1人に1つ", () => {
  it("ほかの人が使っている ID は取れない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      expect(await db.saveName(b, "しおり", "shiori")).toBe("handle_taken");
    }));

  it("大文字や全角で打っても、同じ ID と数える", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      for (const typed of ["SHIORI", "ｓｈｉｏｒｉ"]) {
        expect(await db.saveName(b, "x", typed), typed).toBe("handle_taken");
      }
    }));

  it("1人が名前の行を2つ持てない（2回目の保存は、1つ目を直す）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      expect(await db.saveName(a, "二つ目", "second_one")).toBeNull();
      const { rows } = await db.query("select handle from public.profiles where user_id = $1", [a.id]);
      expect(rows).toEqual([{ handle: "second_one" }]);
    }));

  it("初めて作る画面からの保存は、先に作った名前を書き換えない（同時に来ても）", async () => {
    const setup = await Db.open();
    const one = await Db.open();
    const two = await Db.open();
    const a = await setup.newUser();
    try {
      const create = async (conn: Db, nickname: string, handle: string) => {
        await conn.query("begin");
        await conn.query("set local role authenticated");
        await conn.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: a.id, role: "authenticated" })]);
        return conn.answer("select public.save_name($1, $2, first => true)", [nickname, handle]);
      };
      expect(await create(one, "先の名前", "saki_no")).toEqual({ problem: null });
      const second = create(two, "あとの名前", "ato_no");
      await setup.waitUntilBlocked(two);
      await one.query("commit");
      // 黙って捨てず、もうある事を返す
      expect(await second).toEqual({ problem: "already_made" });
      await two.query("commit");
      const { rows } = await setup.query("select nickname, handle from public.profiles where user_id = $1", [a.id]);
      expect(rows).toEqual([{ nickname: "先の名前", handle: "saki_no" }]);
      // 変える画面からの保存は、書き換える
      await setup.tx(async () => {
        expect(await setup.saveName(a, "あとの名前", "ato_no")).toBeNull();
        const after = await setup.query("select nickname, handle from public.profiles where user_id = $1", [a.id]);
        expect(after.rows).toEqual([{ nickname: "あとの名前", handle: "ato_no" }]);
      });
    } finally {
      await setup.query("delete from auth.users where id = $1", [a.id]);
      await Promise.all([setup.close(), one.close(), two.close()]);
    }
  });

  it("初めて作る画面からの保存が、もうある名前と同じなら、できた事にする（返事だけ届かなかったやり直し）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "月夜のしおり", "tsukiyo_shiori");
      const again = (nickname: string, handle: string) =>
        db.as(a, () => db.answer("select public.save_name($1, $2, first => true)", [nickname, handle]));
      expect(await again(" 月夜のしおり ", "ＴＳＵＫＩＹＯ_shiori")).toEqual({ problem: null });
      expect(await again("月夜のしおり", "ato_no")).toEqual({ problem: "already_made" });
      expect(await again("あとの名前", "tsukiyo_shiori")).toEqual({ problem: "already_made" });
    }));

  it("変えない欄（null）は、今の値のまま残り、確かめでも知らせない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "月夜のしおり", "tsukiyo_shiori");
      const save = (nickname: string | null, handle: string | null) =>
        db.as(a, () => db.answer("select public.save_name($1, $2)", [nickname, handle]));
      const now = async () => (await db.query("select nickname, handle from public.profiles where user_id = $1", [a.id])).rows[0];
      expect(await save("雨の日の文庫", null)).toEqual({ problem: null });
      expect(await now()).toEqual({ nickname: "雨の日の文庫", handle: "tsukiyo_shiori" });
      expect(await save(null, "amenohi")).toEqual({ problem: null });
      expect(await now()).toEqual({ nickname: "雨の日の文庫", handle: "amenohi" });
      expect(await db.as(a, () => db.answer("select public.check_name(null, null)"))).toEqual({ nickname: null, handle: null });
      // 名前がまだ無い人は、空のままでは作れない
      const b = await db.newUser();
      expect(await db.as(b, () => db.answer("select public.save_name(null, 'karappo')"))).toEqual({ problem: "nickname_empty" });
    }));

  it("2人が同時に同じ ID を取りに来ても、片方だけが入る", async () => {
    const setup = await Db.open();
    const one = await Db.open();
    const two = await Db.open();
    const a = await setup.newUser();
    const b = await setup.newUser();
    try {
      const claim = async (conn: Db, who: { id: string }) => {
        await conn.query("begin");
        await conn.query("set local role authenticated");
        await conn.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.id, role: "authenticated" })]);
        return (await conn.answer<{ problem: string | null }>("select public.save_name('同時', 'same_time')")).problem;
      };
      expect(await claim(one, a)).toBeNull();
      const second = claim(two, b);
      await setup.waitUntilBlocked(two);
      await one.query("commit");
      expect(await second).toBe("handle_taken");
      await two.query("rollback");
      const { rows } = await setup.query("select count(*)::int as n from public.profiles where handle = 'same_time'");
      expect(rows[0].n).toBe(1);
    } finally {
      await setup.query("delete from auth.users where id = any($1)", [[a.id, b.id]]);
      await Promise.all([setup.close(), one.close(), two.close()]);
    }
  });
});

describe("場面2 入れた字が仕掛けとして動かない", () => {
  it("見えない字と向きを変える字を外して保存し、画面の側と同じ結果になる", () =>
    db.tx(async () => {
      const samples = [
        `${cp(0x202e)}月夜${cp(0x200b)}の${cp(0x2066)}しおり${cp(0xfeff)}`,
        `${cp(0x3000)} 月夜 しおり ${cp(0x3000)}`,
        "月夜\nの\tしおり",
        cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
        cp(0x8fbb, 0xe0100),
        `本${cp(0xe0041, 0xe0042)}虫`,
        `${cp(0x115f, 0x3164)}x`,
      ];
      const a = await db.newUser();
      await db.as(a, async () => {
        for (const s of samples) {
          const { rows } = await db.query<{ c: string }>("select private.clean_nickname($1) as c", [s]);
          expect(rows[0].c).toBe(cleanNickname(s));
        }
      });
      const { rows } = await db.createName(a, samples[0], "tsukiyo");
      expect(rows[0].nickname).toBe("月夜のしおり");
    }));

  it("HTML や SQL に見える字は、ただの字として保存され、表はそのまま", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      const r1 = await db.createName(a, "<b>しおり</b>", "html_like");
      expect(r1.rows[0].nickname).toBe("<b>しおり</b>");
      const r2 = await db.createName(b, "'); drop table x;--", "sql_like");
      expect(r2.rows[0].nickname).toBe("'); drop table x;--");
      const { rows } = await db.query("select count(*)::int as n from public.profiles where user_id = any($1)", [[a.id, b.id]]);
      expect(rows[0].n).toBe(2);
    }));

  it("ID に使えない字・長さは断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const cases: [string, string][] = [
        ["shi-ori", "handle_chars"],
        ["しおり", "handle_chars"],
        ["shi ori", "handle_chars"],
        ["ab", "handle_short"],
        ["a".repeat(21), "handle_long"],
      ];
      for (const [h, problem] of cases) {
        expect(await db.saveName(a, "x", h), h).toBe(problem);
      }
    }));

  it("空や見えない字だけの呼び名、21字の呼び名は断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const cases: [string, string][] = [
        ["", "nickname_empty"],
        [cp(0x3000, 0x200b, 0x200d, 0xfe0f), "nickname_empty"],
        [cp(0xe0080), "nickname_empty"],
        [cp(0xe0fff, 0xfff0, 0x1d159), "nickname_empty"],
        ["あ".repeat(21), "nickname_long"],
      ];
      for (const [n, problem] of cases) {
        expect(await db.saveName(a, n, "abc"), n).toBe(problem);
      }
      const ok = await db.createName(a, cp(0x1f4da).repeat(20), "emoji_ok");
      expect(ok.rows).toHaveLength(1);
    }));

  it("長さと字の種類の決まりは、画面の側と同じ", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const nicknames = ["", "あ".repeat(20), "あ".repeat(21), cp(0x200d, 0x3000), cp(0x1f4da).repeat(21), "月夜のしおり"];
      const handles = ["", "ab", "abc", "a".repeat(20), "a".repeat(21), "shi-ori", "SHIORI", "@shiori"];
      await db.as(a, async () => {
        for (const n of nicknames) {
          const { rows } = await db.query<{ p: string | null }>("select private.nickname_problem(private.clean_nickname($1)) as p", [n]);
          expect(rows[0].p).toBe(nicknameProblem(cleanNickname(n)));
        }
        for (const typed of handles) {
          const h = normalizeHandle(typed);
          const { rows } = await db.query<{ p: string | null }>("select private.handle_problem($1) as p", [h]);
          expect(rows[0].p).toBe(handleProblem(h));
        }
      });
    }));
});

describe("場面2 見えない字の外し方は、画面の側と置き場の側で全部の字について同じ", () => {
  it("1字ずつ全部の字を試し、外される字の集まりが同じ", { timeout: 120_000 }, () =>
    db.tx(async () => {
      const a = await db.newUser();
      const removedInDb = await db.as(a, async () => {
        const { rows } = await db.query<{ cps: number[] }>(
          `select coalesce(array_agg(i order by i), '{}') as cps from generate_series(1, 1114111) i
           where (i < 55296 or i > 57343) and private.clean_nickname('a' || chr(i) || 'a') = 'aa'`,
        );
        return rows[0].cps;
      });
      const removedInApp: number[] = [];
      for (let i = 1; i <= 0x10ffff; i++) {
        if (i >= 0xd800 && i <= 0xdfff) continue;
        if (cleanNickname(`a${String.fromCodePoint(i)}a`) === "aa") removedInApp.push(i);
      }
      expect(removedInDb).toEqual(removedInApp);
    }));
});

describe("場面3 自分の名前は、自分だけが変えられる", () => {
  it("ほかの人の名前は書き換えられない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      const r = await db.refused(b, "update public.profiles set nickname = '乗っ取り' where user_id = $1", [a.id]);
      expect(r.code).toBe("42501");
      // 保存の関数は、入っている本人の行にしか書かない
      await db.createName(b, "乗っ取り", "takeover");
      const { rows } = await db.query("select nickname from public.profiles where user_id = $1", [a.id]);
      expect(rows[0].nickname).toBe("しおり");
    }));

  it("名前の表には直に書けない（作るのも直すのも、保存の関数からだけ）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      expect((await db.refused(a, "insert into public.profiles (nickname, handle) values ('しおり', 'shiori')")).code).toBe("42501");
      await db.createName(a, "しおり", "shiori");
      expect((await db.refused(a, "update public.profiles set nickname = '栞'")).code).toBe("42501");
    }));

  it("ほかの人の名前の行を作れない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      const r = await db.refused(b, "insert into public.profiles (user_id, nickname, handle) values ($1, 'x', 'someone')", [a.id]);
      expect(r.code).toBe("42501");
    }));

  it("自分の行の持ち主や作った日を変えられない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      expect((await db.refused(a, "update public.profiles set user_id = $1", [b.id])).code).toBe("42501");
      expect((await db.refused(a, "update public.profiles set created_at = now() - interval '1 year'")).code).toBe("42501");
    }));

  it("名前の行は消せない（消えるのはログインの名簿から人を消した時だけ）", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      expect((await db.refused(a, "delete from public.profiles")).code).toBe("42501");
      await db.query("delete from auth.users where id = $1", [a.id]);
      const { rows } = await db.query("select count(*)::int as n from public.profiles where user_id = $1", [a.id]);
      expect(rows[0].n).toBe(0);
    }));

  it("入っていない人は、読むことも書くことも、ID を確かめることもできない", () =>
    db.tx(async () => {
      expect((await db.refused("anon", "select * from public.profiles")).code).toBe("42501");
      expect((await db.refused("anon", "insert into public.profiles (nickname, handle) values ('x', 'anon_user')")).code).toBe("42501");
      expect((await db.refused("anon", "select public.check_name('x', 'abc')")).code).toBe("42501");
      expect((await db.refused("anon", "select public.save_name('x', 'anon_user')")).code).toBe("42501");
    }));

  it("自分の名前は変えられ、直した日が新しくなる", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      await db.query("update public.profiles set updated_at = now() - interval '1 day' where user_id = $1", [a.id]);
      expect(await db.saveName(a, "栞", "Shiori_2")).toBeNull();
      const { rows } = await db.query<{ nickname: string; handle: string; fresh: boolean }>(
        "select nickname, handle, updated_at > now() - interval '1 minute' as fresh from public.profiles where user_id = $1",
        [a.id],
      );
      expect(rows[0]).toEqual({ nickname: "栞", handle: "shiori_2", fresh: true });
    }));
});

describe("場面4 ログインの情報は、ほかの人に見えない", () => {
  it("ほかの人の名前の行は読めない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      await db.createName(b, "文庫", "bunko");
      const { rows } = await db.as(b, () => db.query<{ handle: string }>("select handle from public.profiles"));
      expect(rows.map((r) => r.handle)).toEqual(["bunko"]);
    }));

  it("ログインの名簿（メールなど）は読めない", () =>
    db.tx(async () => {
      const a = await db.newUser();
      expect((await db.refused(a, "select email from auth.users")).code).toBe("42501");
      expect((await db.refused("anon", "select email from auth.users")).code).toBe("42501");
    }));

  it("名前の行にメールの欄は無い", async () => {
    const { rows } = await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'profiles' order by ordinal_position",
    );
    expect(rows.map((r) => r.column_name)).toEqual(["user_id", "nickname", "handle", "created_at", "updated_at"]);
  });

  it("ID を確かめて分かるのは「使われているか」だけで、自分の今の ID は使われていないと数える", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const b = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      expect(await db.as(b, () => db.answer("select public.check_name('文庫', 'SHIORI')"))).toEqual({ nickname: null, handle: "handle_taken" });
      expect(await db.as(a, () => db.answer("select public.check_name('しおり', 'shiori')"))).toEqual({ nickname: null, handle: null });
    }));
});

describe("場面8 運営になりすませない", () => {
  const cyrillicO = cp(0x43e);
  const cherokeeB = cp(0x13f4);
  const greekCaps = cp(0x392, 0x39f, 0x39f, 0x39a, 0x3a4, 0x39f) + "W" + cp(0x39d);
  const official = [
    "Book★Town",
    `Book${cp(0x1f4da)}Town`,
    "BookーTown",
    "運★営",
    "公♪式",
    "BOOKタウン",
    "ぶっくタウン",
    `${cherokeeB}ookTown`,
    greekCaps,
    "BookTown読書会",
    "ブックタウン",
    "ぶっくたうん",
    "ﾌﾞｯｸﾀｳﾝ",
    "Ｂｏｏｋ　Ｔｏｗｎ",
    "Book・Town",
    "B00kT0wn",
    `b${cyrillicO}${cyrillicO}ktown`,
    "運営です",
    "BookTown公式",
    "公式アカウント",
    "スタッフ",
    "オフィシャル",
    "ADM1N",
    "Official",
    "staff",
    // 飾りの付いた字
    "àdmin",
    "Bóoktown",
    `Boo${cp(0x336)}kTown`,
    "ɓooktown",
    "ʙᴏᴏᴋᴛᴏᴡɴ",
    // 囲みの字、よその国の字、絵のような字
    "🅱ooktown",
    "🅑🅞🅞🅚🅣🅞🅦🅝",
    "🇧ooktown",
    "booĸtown",
    "ბooktown",
    "bσσktσwn",
    "ᗷOOKTOᗯᑎ",
    "6ooktown",
    // 記号や縦の線を挟む
    "公|式",
    "公｜式",
    "公丨式",
    "公l式",
    "運|営",
    "B|ookTown",
    "B｜ookTown",
    // 大きい・小さいかな、似た形のかなと漢字
    "ブツクタウン",
    "ブックタゥン",
    "ブック夕ウン",
    "プックタウン",
    "ブックタウソ",
    "フ゛ックタウン",
    "オフイシャル",
    "スタツフ",
    "ス夕ッフ",
    "运营",
    "運營",
    "運宮",
    // 漢字とかなを混ぜる、かなだけで書く
    "うん営",
    "ウン営",
    "運えい",
    "運エイ",
    "うんゑい",
    "うん★営",
    "公しき",
    "公シキ",
    "こう式",
    "こうしき",
    "コウシキ",
    "アドミン",
    "書店うん営",
    "こちらうんえい",
    "こちらうん営",
    "本屋運えい",
    "ほんやこうしき",
  ];
  const fine = [
    "月夜のしおり",
    "バドミントン部",
    "読書家",
    "公園のベンチ",
    "運動会",
    "booklover",
    "town",
    "ブックカフェ",
    "ダウンタウン",
    "夕焼け",
    "工藤",
    "紫式部",
    "営業マン",
    "二宮",
    "東京|大阪",
    "スタンプ",
    "フィッシュ",
    "エイリアン",
    "幸運の栞",
    "うんどう会",
    "強運えびす",
    "硬式テニス",
    "公園しき",
    "ブラウン宮本",
    "ブラウン営業部",
    "タウン営業部",
    "強運エイト",
    "幸運えいこ",
    "こうしきテニス",
    "こうしき野球",
    "りょこうしきん",
    "アドベンチャー",
    "José",
    "Müller",
    "Łukasz",
    "Михаил",
    "김민수",
    "📚🐛",
  ];

  it("運営に見える呼び名は断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      for (const n of official) {
        await db.resetTurns(a);
        expect(await db.saveName(a, n, "abc"), n).toBe("nickname_reserved");
      }
    }));

  it("英字のどの1字にアクセントなどの飾りを付けても、運営の言葉は断る", { timeout: 60_000 }, () =>
    db.tx(async () => {
      // 飾りを外すと英字1字になる字を、Unicode から全部集める
      const decorated = new Map<string, string[]>();
      for (let c = 0xa0; c < 0x20000; c++) {
        if (c >= 0xd800 && c < 0xe000) continue;
        const base = cp(c).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
        if (/^[a-z]$/.test(base)) decorated.set(base, [...(decorated.get(base) ?? []), cp(c)]);
      }
      const names = ["booktown", "admin", "official", "staff"].flatMap((word) =>
        [...word].flatMap((letter, i) => (decorated.get(letter) ?? []).map((d) => word.slice(0, i) + d + word.slice(i + 1))),
      );
      expect(names.length).toBeGreaterThan(1000);
      const { rows } = await db.query<{ n: string }>(
        `select n from unnest($1::text[]) n
         where private.nickname_problem(private.clean_nickname(n)) is distinct from 'nickname_reserved'`,
        [names],
      );
      expect(rows.map((r) => r.n)).toEqual([]);
    }));

  it("運営と関係ない呼び名は通る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.as(a, async () => {
        for (const n of fine) {
          const checked = await db.answer<{ nickname: string | null }>("select public.check_name($1, 'abc')", [n]);
          expect(checked.nickname, n).toBeNull();
        }
      });
    }));

  const officialHandles = [
    "booktown",
    "book_town",
    "b00kt0wn",
    "booktown_jp",
    "my_booktown",
    "official_x",
    "admin",
    "adm1n",
    "adrnin",
    "staff",
    "support_team",
    "moderator",
    "unei",
    "unei_san",
    "x_unei",
    "x_un_ei",
    "my_u_nei",
    "x_un_ei_2",
    "x_un_ei01",
    "x_un_e1",
    "x_un_ei2_jp",
    "x_u_n3i",
    "koushiki",
    "kosiki",
    "unnei",
    "un_ei",
    "u_nei",
  ];
  const fineHandles = ["badminton", "june_iris", "tsukiyo_shiori", "honnomushi", "tsunei", "neko_une_ito", "neko_une_1", "ame_u_neiro"];

  it("運営に見える ID は断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      for (const h of officialHandles) {
        await db.resetTurns(a);
        expect(await db.saveName(a, "x", h), h).toBe("handle_reserved");
      }
    }));

  it("運営と関係ない ID は通る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.as(a, async () => {
        for (const h of fineHandles) {
          const checked = await db.answer<{ handle: string | null }>("select public.check_name('x', $1)", [h]);
          expect(checked.handle, h).toBeNull();
        }
      });
    }));

  it("変える時も同じ決まりで断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      await db.createName(a, "しおり", "shiori");
      expect(await db.saveName(a, "しおり", "booktown_staff")).toBe("handle_reserved");
      expect(await db.saveName(a, "運営", "shiori")).toBe("nickname_reserved");
    }));
});

describe("ログインの名簿の、本人が書ける欄", () => {
  it("Google から届く名前などは入り、1万バイトを超える物は断る", () =>
    db.tx(async () => {
      const a = await db.newUser();
      const write = async (data: object) => {
        await db.query("savepoint w");
        try {
          await db.query("update auth.users set raw_user_meta_data = $2 where id = $1", [a.id, JSON.stringify(data)]);
          return null;
        } catch (e) {
          await db.query("rollback to savepoint w");
          return (e as Error).message;
        }
      };
      expect(await write({ full_name: "栞".repeat(100), avatar_url: `https://example.com/${"a".repeat(2000)}` })).toBeNull();
      expect(await write({ big: "x".repeat(10_000) })).toBe("user_data_long");
      expect(await write({ big: "栞".repeat(4_000) })).toBe("user_data_long");
      await expect(
        db.query(
          `insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
           values (gen_random_uuid(), $1, $2, 'totp', 'unverified', now(), now())`,
          [a.id, "x".repeat(1_001)],
        ),
      ).rejects.toThrow("factor_name_long");
    }));
});

describe("サイコロの言葉", () => {
  // アプリと同じ入っている人の立場で、回数の数を空けながら全部の組み合わせを見る
  it("すべての組み合わせが、置き場の側の決まりも通る", { timeout: 60_000 }, () =>
    db.tx(async () => {
      const a = await db.newUser();
      for (const m of MOODS) {
        for (const b of BOOKS) {
          await db.resetTurns(a);
          const checked = await db.as(a, () =>
            db.answer("select public.check_name($1, $2)", [m.word + b.word, `${m.reading}_${b.reading}`]),
          );
          expect(checked, m.word + b.word).toEqual({ nickname: null, handle: null });
        }
      }
    }));
});

describe("許しの形", () => {
  it("名前の表は、データの置き場の側の決まり（RLS）が付いている", async () => {
    const { rows } = await db.query<{ on: boolean }>("select relrowsecurity as on from pg_class where oid = 'public.profiles'::regclass");
    expect(rows[0].on).toBe(true);
  });

  it("名前の表の決まりは「本人だけ読める」の1つだけ（直に書く決まりは残さない）", async () => {
    const { rows } = await db.query<{ policyname: string; cmd: string }>(
      "select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'profiles' order by policyname",
    );
    expect(rows).toEqual([{ policyname: "profiles_select_own", cmd: "SELECT" }]);
  });

  it("入っていない人には、名前の表への許しが1つも無い", async () => {
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from unnest(array['select','insert','update','delete','truncate','references','trigger']) p
       where has_table_privilege('anon', 'public.profiles', p)`,
    );
    expect(rows[0].n).toBe(0);
  });

  it("入っている人は、読むことだけ（書くのは保存の関数から）", async () => {
    const q = async (sql: string) => (await db.query<{ v: boolean }>(`select ${sql} as v`)).rows[0].v;
    expect(await q("has_table_privilege('authenticated', 'public.profiles', 'select')")).toBe(true);
    for (const p of ["insert", "update", "delete", "truncate", "references", "trigger"]) {
      expect(await q(`has_table_privilege('authenticated', 'public.profiles', '${p}')`), p).toBe(false);
    }
    for (const col of ["user_id", "nickname", "handle", "created_at", "updated_at"]) {
      for (const p of ["insert", "update"]) {
        expect(await q(`has_column_privilege('authenticated', 'public.profiles', '${col}', '${p}')`), `${col} ${p}`).toBe(false);
      }
    }
    expect(await q("has_function_privilege('authenticated', 'public.save_name(text, text, boolean)', 'execute')")).toBe(true);
  });

  it("API から呼べる関数は、どれも本体に何も返さない（数えた回数が、頼み方に左右されないように）", async () => {
    const { rows } = await db.query<{ name: string }>(
      `select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prorettype <> 'void'::regtype and has_function_privilege('authenticated', p.oid, 'execute')`,
    );
    expect(rows).toEqual([]);
  });

  it("public のどの表にも RLS が付き、入っていない人への許しが無い（この先の表も）", async () => {
    const { rows } = await db.query<{ name: string }>(
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
         and (not c.relrowsecurity and c.relkind in ('r', 'p')
              or has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger'))`,
    );
    expect(rows).toEqual([]);
  });

  it("持ち主の力で動く関数は、どれも探す場所（search_path）を決めてある", async () => {
    const { rows } = await db.query<{ name: string }>(
      `select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('private', 'public') and p.prosecdef
         and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`,
    );
    expect(rows).toEqual([]);
  });

  it("中で使う関数は、入っていない人には呼べない", async () => {
    const { rows } = await db.query<{ name: string }>(
      `select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('private', 'public')
         and has_function_privilege('anon', p.oid, 'execute')`,
    );
    expect(rows).toEqual([]);
  });
});
