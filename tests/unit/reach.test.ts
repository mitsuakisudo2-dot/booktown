import { afterEach, describe, expect, it, vi } from "vitest";
import { cookiesToWrite, guardedFetch } from "@/lib/supabase/reach";

// Supabase への通信の守り：待つ長さ、印の更新の失敗、データの置き場の答えの形

const REFRESH = "https://example.test/auth/v1/token?grant_type=refresh_token";
const USER = "https://example.test/auth/v1/user";
const RPC = "https://example.test/rest/v1/rpc/check_name";

function reply(make: (init?: RequestInit) => Promise<Response> | Response) {
  vi.stubGlobal("fetch", vi.fn(async (_input: unknown, init?: RequestInit) => make(init)));
}
const never = (init?: RequestInit) =>
  new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));

afterEach(() => vi.unstubAllGlobals());

describe("通信の守り", () => {
  it("印の更新が混み合い・障害で断られたら、印を残す合図を立て、くり返さない種類の失敗で返す", async () => {
    for (const status of [429, 500, 503]) {
      reply(() => new Response("{}", { status }));
      const { fetch, reach } = guardedFetch();
      expect((await fetch(REFRESH)).status).toBe(429);
      expect(reach).toMatchObject({ keepSession: true, unreachable: true, failure: { status } });
    }
  });

  it("届かないと分かった後は、更新を聞き直さない", async () => {
    reply(() => new Response("{}", { status: 200 }));
    const { fetch: guarded, reach } = guardedFetch();
    reach.unreachable = true;
    expect((await guarded(REFRESH)).status).toBe(429);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("更新できなかっただけの時は印を消さず、入り直して新しい印を書く時は、古い残りも消す", () => {
    const forget = { name: "sb-x-auth-token.1", value: "" };
    const verifier = { name: "sb-x-auth-token-code-verifier", value: "v" };
    const fresh = { name: "sb-x-auth-token.0", value: "base64-new" };
    const failed = { keepSession: true, unreachable: true };
    expect(cookiesToWrite(failed, [forget, verifier])).toEqual([verifier]);
    expect(cookiesToWrite(failed, [fresh, forget])).toEqual([fresh, forget]);
    expect(cookiesToWrite({ keepSession: false, unreachable: false }, [forget])).toEqual([forget]);
  });

  it("印そのものが断られた時（400）は、そのまま返す（ログアウトの扱いになる）", async () => {
    reply(() => new Response("{}", { status: 400 }));
    const { fetch, reach } = guardedFetch();
    expect((await fetch(REFRESH)).status).toBe(400);
    expect(reach).toEqual({ keepSession: false, unreachable: false });
  });

  it("返事が来なければ、決めた時間でやめる", async () => {
    reply(never);
    const refresh = guardedFetch(30);
    expect((await refresh.fetch(REFRESH)).status).toBe(429);
    expect(refresh.reach.keepSession).toBe(true);

    const user = guardedFetch(30);
    await expect(user.fetch(USER)).rejects.toMatchObject({ name: "AbortError" });
    expect(user.reach).toMatchObject({ keepSession: false, unreachable: true });
  });

  it("印の更新の返事が、頭だけ届いて本体が止まった時も、印を残す", async () => {
    reply((init) => {
      const body = new ReadableStream({
        start: (c) => init?.signal?.addEventListener("abort", () => c.error(init.signal!.reason)),
      });
      return new Response(body, { status: 200 });
    });
    const { fetch, reach } = guardedFetch(30);
    expect((await fetch(REFRESH)).status).toBe(429);
    expect(reach).toMatchObject({ keepSession: true, unreachable: true });
  });

  it("呼ぶ側が先にやめた時は、届かない事にはしない", async () => {
    reply(never);
    const { fetch, reach } = guardedFetch();
    const stop = new AbortController();
    const asked = fetch(USER, { signal: stop.signal });
    stop.abort();
    await expect(asked).rejects.toMatchObject({ name: "AbortError" });
    expect(reach.unreachable).toBe(false);
  });

  it("データの置き場の答え（返事の頭）を本体に直す。失敗した返事はそのまま", async () => {
    reply(() => new Response(null, { status: 204, headers: { "x-answer": '{"problem":null}' } }));
    const { fetch } = guardedFetch();
    expect(await (await fetch(RPC)).json()).toEqual({ problem: null });
    reply(() => new Response("{}", { status: 429 }));
    expect((await fetch(RPC)).status).toBe(429);
  });
});
