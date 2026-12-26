import { describeFailure, type FailureKind } from "@/lib/log";

// Supabase への通信に、どこでも同じ守りを付ける（proxy.ts と server.ts の両方で使う）。
// 1. 待つ長さに上限を付ける
// 2. ログインの印の更新が、混み合い・障害・時間切れで失敗した時は、1回でやめて印を残す
//    （auth-js は、障害なら30秒近くくり返し、混み合いなら印を消してしまうため）
// 3. データの置き場の関数の答え（返事の頭の X-Answer）を、ふつうの返事の形に直す

/** 1回の通信を待つ長さ */
const WAIT_MS = 5_000;

/** proxy.ts で Supabase に届かなかった事を、画面の側へ伝える頭。外から届いた物は proxy.ts が消す */
export const UNREACHABLE_HEADER = "x-supabase-unreachable";

export type Reach = {
  /** この通信の道で、印の更新に失敗した。印を消す書き込みを送らない */
  keepSession: boolean;
  /** Supabase に届かない。この後も聞き直さずに、失敗の画面を出す */
  unreachable: boolean;
  /** 記録に残す、失敗の種類 */
  failure?: FailureKind;
};

/** ログインの印のクッキーの名前（長い時は .0 .1 と分かれる。ログインの途中の合言葉は含まない） */
export const SESSION_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

/** 書き込むクッキー。更新できなかっただけの時は、消す書き込みを外す（新しい印を書く時は、古い残りを消す分も全部そのまま） */
export function cookiesToWrite<T extends { name: string; value: string }>(reach: Reach, cookies: T[]): T[] {
  const renewed = cookies.some((c) => SESSION_COOKIE.test(c.name) && c.value !== "");
  return !reach.keepSession || renewed ? cookies : cookies.filter((c) => c.value !== "");
}

function isRefresh(url: URL): boolean {
  return url.pathname.endsWith("/auth/v1/token") && url.searchParams.get("grant_type") === "refresh_token";
}

export function guardedFetch(waitMs = WAIT_MS): { fetch: typeof fetch; reach: Reach } {
  const reach: Reach = { keepSession: false, unreachable: false };

  const guarded: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const refresh = isRefresh(url);
    const giveUp = (failure: FailureKind) => {
      reach.keepSession = true;
      reach.unreachable = true;
      reach.failure = failure;
      // くり返さない種類の失敗として返す。印を消す書き込みは、呼ぶ側が keepSession を見て止める
      return Response.json({ code: 429, error_code: "refresh_unavailable", msg: "refresh unavailable" }, { status: 429 });
    };

    // 届かないと分かっているなら、聞き直さない（部品は、用意しただけでも古い印を更新しようとする）
    if (refresh && reach.unreachable) return giveUp(reach.failure ?? {});

    const timeout = AbortSignal.timeout(waitMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(input, { ...init, signal });
      // 印の更新は、本体まで読み切ってから返す（頭だけ届いて本体が止まった時も、下と同じ扱いにするため）
      if (refresh) response = new Response(await response.arrayBuffer(), response);
    } catch (error) {
      if (refresh) return giveUp({ ...describeFailure(error), status: 0 });
      if (!timeout.aborted) throw error;
      if (url.pathname.includes("/auth/v1/")) {
        reach.unreachable = true;
        reach.failure = { ...describeFailure(error), status: 0 };
      }
      // 部品が「もう一度」と聞き直さない種類の失敗にする
      throw new DOMException("時間切れ", "AbortError");
    }
    if (refresh && (response.status === 429 || response.status >= 500)) {
      return giveUp({ status: response.status });
    }
    const answer = response.headers.get("x-answer");
    if (response.ok && answer !== null) {
      return new Response(answer, { status: 200, headers: { "content-type": "application/json" } });
    }
    return response;
  };

  return { fetch: guarded, reach };
}
