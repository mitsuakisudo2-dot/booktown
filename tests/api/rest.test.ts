import { afterAll, beforeAll, describe, expect, it } from "vitest";

// アプリを通さず、Supabase の入口（API）に直に来た時に断られるかを、2人の立場で攻めて見る。
// 手元の Supabase（supabase start）を相手にする。値は supabase status から渡す（手元だけの鍵で、秘密ではない）。

const API = process.env.SUPABASE_API_URL ?? "";
const PUBLIC_KEY = process.env.SUPABASE_PUBLIC_KEY ?? "";
const ADMIN_KEY = process.env.SUPABASE_ADMIN_KEY ?? "";
const ready = Boolean(API && PUBLIC_KEY && ADMIN_KEY);

// 人を作って消すので、手元の Supabase にしか繋がない
if (ready && !["127.0.0.1", "localhost"].includes(new URL(API).hostname)) {
  throw new Error("API の確かめは、手元の Supabase にだけ繋ぎます");
}

// GitHub の確かめでは、値が無くても黙って飛ばさず、落とす
it.runIf(Boolean(process.env.CI))("GitHub の確かめでは、手元の Supabase の値が渡っている", () => {
  expect(ready).toBe(true);
});

type Person = { id: string; token: string; email: string };

async function call(path: string, init: RequestInit & { token?: string; key?: string } = {}) {
  const headers = new Headers(init.headers);
  headers.set("apikey", init.key ?? PUBLIC_KEY);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  // 確かめ・サイコロ・保存の答えは、返事の頭に載る
  const header = res.headers.get("x-answer");
  return { status: res.status, answer: header === null ? undefined : (JSON.parse(header) as unknown), json: json as Record<string, unknown> & unknown[] };
}

const admin = (path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${ADMIN_KEY}`);
  return call(path, { ...init, headers, key: ADMIN_KEY });
};

/** 人を1人足して入る。メールの入口は閉じてあるので、管理の道で作った1回だけの印で入る */
async function person(): Promise<Person> {
  const email = `api-${crypto.randomUUID()}@example.com`;
  const made = await admin("/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, email_confirm: true }),
  });
  expect(made.status, JSON.stringify(made.json)).toBe(200);
  const link = await admin("/auth/v1/admin/generate_link", {
    method: "POST",
    body: JSON.stringify({ type: "magiclink", email }),
  });
  expect(link.status, JSON.stringify(link.json)).toBe(200);
  const signedIn = await call("/auth/v1/verify", {
    method: "POST",
    body: JSON.stringify({ type: "magiclink", token_hash: link.json.hashed_token }),
  });
  expect(signedIn.status, JSON.stringify(signedIn.json)).toBe(200);
  return { id: String(made.json.id), token: String(signedIn.json.access_token), email };
}

describe.skipIf(!ready)("API に直に来た時", () => {
  let a: Person;
  let b: Person;

  beforeAll(async () => {
    a = await person();
    b = await person();
    const res = await call("/rest/v1/rpc/save_name", {
      method: "POST",
      token: a.token,
      body: JSON.stringify({ nickname: "しおり", handle: `a_${a.id.slice(0, 8)}` }),
    });
    expect(res.status, JSON.stringify(res.json)).toBe(204);
    expect(res.answer).toEqual({ problem: null });
  });

  afterAll(async () => {
    for (const p of [a, b]) if (p) await admin(`/auth/v1/admin/users/${p.id}`, { method: "DELETE" });
  });

  it("回数の上限：断られた保存も数え、10分に10回を超えると 429（多すぎる）で断る", async () => {
    const c = await person();
    try {
      const body = JSON.stringify({ nickname: "しおり", handle: `a_${a.id.slice(0, 8)}` });
      for (let i = 0; i < 10; i++) {
        const taken = await call("/rest/v1/rpc/save_name", { method: "POST", token: c.token, body });
        expect(taken.status, `${i}: ${JSON.stringify(taken.json)}`).toBe(204);
        expect(taken.answer).toEqual({ problem: "handle_taken" });
      }
      const over = await call("/rest/v1/rpc/save_name", {
        method: "POST",
        token: c.token,
        body: JSON.stringify({ nickname: "しおり", handle: "free_api_two" }),
      });
      expect(over.status).toBe(429);
      expect(over.json.code).toBe("PT429");
    } finally {
      await admin(`/auth/v1/admin/users/${c.id}`, { method: "DELETE" });
    }
  });

  it("回数の上限：頼み方を変えても、答えを得たのに数えない、という事が起きない", async () => {
    const c = await person();
    try {
      const taken = `a_${a.id.slice(0, 8)}`;
      const ask = (fn: string, query: string, headers: Record<string, string>, body: object) =>
        call(`/rest/v1/rpc/${fn}?${query}`, { method: "POST", token: c.token, headers, body: JSON.stringify(body) });
      const queries = ["", "pgrst_scalar=eq.x", "pgrst_scalar=like.h*", "pgrst_scalar=is.null", "pgrst_scalar=not.is.null"].concat(
        ["limit=0", "offset=1", "select=pgrst_scalar", "select=x", "order=pgrst_scalar"],
      );
      const single = { accept: "application/vnd.pgrst.object+json" };
      const heads: Record<string, string>[] = [{}, single, { accept: "text/csv" }, { prefer: "tx=rollback" }];
      heads.push({ prefer: "handling=strict,max-affected=0" });
      for (const query of queries) {
        for (const headers of heads) {
          // 空いている ID と使われている ID で、返事の形（番号と失敗の種類）が同じ。答えは、失敗した返事には載らない
          const shapes: string[] = [];
          for (const handle of ["free_api_three", taken]) {
            const res = await ask("check_name", query, headers, { nickname: "しおり", handle });
            shapes.push(`${res.status} ${res.json?.code ?? ""}`);
            if (res.status >= 400) expect(res.answer, query).toBeUndefined();
            else expect(res.json, query).toBeNull();
          }
          expect(shapes[0], `${query} ${JSON.stringify(headers)}`).toBe(shapes[1]);
        }
      }
      // 絞り込みを付けても、断られた保存は数えられる
      const body = { nickname: "しおり", handle: taken };
      for (let i = 0; i < 10; i++) {
        expect((await ask("save_name", "pgrst_scalar=is.null", single, body)).answer, `${i}`).toEqual({ problem: "handle_taken" });
      }
      expect((await ask("save_name", "pgrst_scalar=is.null", single, body)).status).toBe(429);
    } finally {
      await admin(`/auth/v1/admin/users/${c.id}`, { method: "DELETE" });
    }
  });

  it("名前の表には直に書けない（自分の行も）。保存は save_name から", async () => {
    const made = await call("/rest/v1/profiles", {
      method: "POST",
      token: b.token,
      body: JSON.stringify({ nickname: "ふみ", handle: `b_${b.id.slice(0, 8)}` }),
    });
    expect(made.status).toBe(403);
    const changed = await call(`/rest/v1/profiles?user_id=eq.${a.id}`, {
      method: "PATCH",
      token: a.token,
      body: JSON.stringify({ nickname: "栞" }),
    });
    expect(changed.status).toBe(403);
    const anon = await call("/rest/v1/rpc/save_name", { method: "POST", body: JSON.stringify({ nickname: "x", handle: "anon_api" }) });
    expect(anon.status).toBe(401);
  });

  it("確かめは送るだけの読み方（GET）では動かず、数える関数には API から届かない", async () => {
    const get = await call("/rest/v1/rpc/check_name?nickname=x&handle=abc", { token: b.token });
    expect(get.status).toBe(405);
    const hidden = await call("/rest/v1/rpc/take_turn", { method: "POST", token: b.token, body: JSON.stringify({ act: "check" }) });
    expect(hidden.status).toBe(404);
  });

  it("サイコロの ID は、候補から空いている物を1つだけ返す。入っていない人は聞けない", async () => {
    const taken = `a_${a.id.slice(0, 8)}`;
    const res = await call("/rest/v1/rpc/first_free_handle", {
      method: "POST",
      token: b.token,
      body: JSON.stringify({ candidates: [taken, "settings", "free_api_one"] }),
    });
    expect(res.status, JSON.stringify(res.json)).toBe(204);
    expect(res.answer).toBe("free_api_one");
    const anon = await call("/rest/v1/rpc/first_free_handle", {
      method: "POST",
      body: JSON.stringify({ candidates: ["free_api_one"] }),
    });
    expect(anon.status).toBe(401);
  });

  it("場面5 新しい人は自分でアカウントを作れない", async () => {
    const res = await call("/auth/v1/signup", {
      method: "POST",
      body: JSON.stringify({ email: `new-${crypto.randomUUID()}@example.com`, password: crypto.randomUUID() }),
    });
    expect(res.status).toBe(400);
    expect(res.json.error_code).toBe("captcha_failed");
  });

  it("場面5 登録・おためし・メールの道は、設定でも閉じてある（人間の確認だけに頼らない）", async () => {
    const res = await call("/auth/v1/settings");
    expect(res.status).toBe(200);
    expect(res.json.disable_signup).toBe(true);
    expect(res.json.external).toMatchObject({ email: false, phone: false, anonymous_users: false });
  });

  it("場面4 メールを直に送る入口は、いる人にもいない人にも同じ答えを返す", async () => {
    const nobody = `nobody-${crypto.randomUUID()}@example.com`;
    const doors: [string, (email: string) => object][] = [
      ["/auth/v1/otp", (email) => ({ email, create_user: false })],
      ["/auth/v1/otp", (email) => ({ email })],
      ["/auth/v1/magiclink", (email) => ({ email })],
      ["/auth/v1/recover", (email) => ({ email })],
      ["/auth/v1/resend", (email) => ({ type: "signup", email })],
      ["/auth/v1/signup", (email) => ({ email, password: "wrong-password" })],
      ["/auth/v1/token?grant_type=password", (email) => ({ email, password: "wrong-password" })],
      ["/auth/v1/verify", (email) => ({ type: "email", email, token: "123456" })],
    ];
    for (const [path, body] of doors) {
      const known = await call(path, { method: "POST", body: JSON.stringify(body(a.email)) });
      const unknown = await call(path, { method: "POST", body: JSON.stringify(body(nobody)) });
      expect(known.status, path).toBeGreaterThanOrEqual(400);
      expect(known, path).toEqual(unknown);
    }
  });

  it("名簿の本人が書ける欄には、大きな物を入れられない。前の中身は残る", async () => {
    const put = (data: object) => call("/auth/v1/user", { method: "PUT", token: b.token, body: JSON.stringify({ data }) });
    const small = await put({ note: "栞" });
    expect(small.status, JSON.stringify(small.json)).toBe(200);
    const big = await put({ big: "x".repeat(20_000) });
    expect(big.status).toBeGreaterThanOrEqual(400);
    // 小さく分けて足しても、合わせた大きさで断る
    const parts: number[] = [];
    for (let i = 0; i < 4; i++) parts.push((await put({ [`part${i}`]: "x".repeat(4_000) })).status);
    expect(parts[0]).toBe(200);
    expect(parts[3]).toBeGreaterThanOrEqual(400);
    const now = await admin(`/auth/v1/admin/users/${b.id}`);
    expect(JSON.stringify(now.json.user_metadata).length).toBeLessThan(10_000);
    expect(now.json.user_metadata).toMatchObject({ note: "栞" });
  });

  it("場面5 名前もメールも無い「おためし」のアカウントも作れない", async () => {
    const res = await call("/auth/v1/signup", { method: "POST", body: JSON.stringify({}) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(["captcha_failed", "signup_disabled", "anonymous_provider_disabled"]).toContain(res.json.error_code);
  });

  it("場面3 同じ ID で「あれば上書き」を送っても、ほかの人の行は書き換わらない", async () => {
    const res = await call("/rest/v1/profiles?on_conflict=handle", {
      method: "POST",
      token: b.token,
      headers: { prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ nickname: "乗っ取り", handle: `a_${a.id.slice(0, 8)}` }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const mine = await call(`/rest/v1/profiles?select=nickname`, { token: a.token });
    expect(mine.json).toEqual([{ nickname: "しおり" }]);
  });

  it("場面4 GraphQL からも、ほかの人の名前の行は読めない", async () => {
    // GraphQL の入口は、使わないので切ってある事が多い。切ってあっても開いていても、ほかの人の行は出てこない事を見る
    const query = JSON.stringify({ query: "{ profilesCollection { edges { node { handle } } } }" });
    const asB = await call("/graphql/v1", { method: "POST", token: b.token, body: query });
    expect(JSON.stringify(asB.json)).not.toContain(`a_${a.id.slice(0, 8)}`);
    const asAnon = await call("/graphql/v1", { method: "POST", body: query });
    expect(JSON.stringify(asAnon.json)).not.toContain(`a_${a.id.slice(0, 8)}`);
  });

  it("場面3 ほかの人の名前は書き換えられない", async () => {
    const res = await call(`/rest/v1/profiles?user_id=eq.${a.id}`, {
      method: "PATCH",
      token: b.token,
      headers: { prefer: "return=representation" },
      body: JSON.stringify({ nickname: "乗っ取り" }),
    });
    expect(res.status).toBe(403);
    const mine = await call(`/rest/v1/profiles?select=nickname`, { token: a.token });
    expect(mine.json).toEqual([{ nickname: "しおり" }]);
  });

  it("場面3 ほかの人の名前の行は作れず、消すこともできない", async () => {
    const made = await call("/rest/v1/profiles", {
      method: "POST",
      token: b.token,
      body: JSON.stringify({ user_id: a.id, nickname: "x", handle: `b_${b.id.slice(0, 8)}` }),
    });
    expect(made.status).toBe(403);
    const removed = await call(`/rest/v1/profiles?user_id=eq.${a.id}`, { method: "DELETE", token: a.token });
    expect(removed.status).toBe(403);
  });

  it("場面4 ほかの人の名前の行は読めず、入っていない人は何も読めない", async () => {
    const asB = await call("/rest/v1/profiles?select=user_id", { token: b.token });
    expect(asB.status).toBe(200);
    expect(asB.json).toEqual([]);
    const asAnon = await call("/rest/v1/profiles?select=*");
    expect(asAnon.status).toBe(401);
  });

  it("場面4 ログインの名簿と、中で使う関数には、API から届かない", async () => {
    for (const schema of ["auth", "private"]) {
      const res = await call("/rest/v1/users?select=email", { token: b.token, headers: { "accept-profile": schema } });
      expect(res.status, schema).toBe(406);
    }
    const hidden = await call("/rest/v1/rpc/handle_taken", { method: "POST", token: b.token, body: JSON.stringify({ h: "x" }) });
    expect(hidden.status).toBe(404);
  });

  it("場面1 ID が使われているかは分かるが、だれの物かは分からない", async () => {
    const res = await call("/rest/v1/rpc/check_name", {
      method: "POST",
      token: b.token,
      body: JSON.stringify({ nickname: "文庫", handle: `a_${a.id.slice(0, 8)}` }),
    });
    expect(res.answer).toEqual({ nickname: null, handle: "handle_taken" });
    const anon = await call("/rest/v1/rpc/check_name", { method: "POST", body: JSON.stringify({ nickname: "x", handle: "abc" }) });
    expect(anon.status).toBe(401);
  });

  it("場面4 ログアウトした後の印では、もう読めない", async () => {
    const c = await person();
    try {
      const out = await call("/auth/v1/logout?scope=local", { method: "POST", token: c.token });
      expect(out.status).toBe(204);
      const user = await call("/auth/v1/user", { token: c.token });
      expect(user.status).toBe(403);
    } finally {
      await admin(`/auth/v1/admin/users/${c.id}`, { method: "DELETE" });
    }
  });
});
