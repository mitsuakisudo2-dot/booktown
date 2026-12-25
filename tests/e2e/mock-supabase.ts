// 画面の確かめで使う、Supabase の見せかけ。
// 本物の Google を通らずに「入る」「招いていない人が入ろうとする」を試すために、
// ログイン（/auth/v1）と名前の表（/rest/v1）の、このアプリが使う所だけをまねる。
// 名前の決まりの正本はデータの置き場の側（tests/db で確かめる）。ここは画面の動きを見るための写し。
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { cleanNickname, handleProblem, nicknameProblem } from "../../lib/names/rules.ts";

const PORT = Number(process.env.MOCK_PORT ?? 54399);

type User = { id: string; email: string; invited: boolean };
type Profile = { user_id: string; nickname: string; handle: string };

const users = new Map<string, User>();
const profiles = new Map<string, Profile>();
const codes = new Map<string, { userId: string; challenge: string }>();
const sessions = new Map<string, { userId: string; refresh: string }>();

let nextLogin: "invited" | "stranger" | "other" = "invited";
// true の間は、Supabase が落ちているふりをする（ログインと表の返事を 500 にする）
let down = false;
// 回数の上限に当たったふりをする。"all" は確かめと書き込みを全部、"check" は打っている途中の確かめだけを 429 にする
let limited: false | "all" | "check" = false;
// ログインの印（/token）の返事。"limit" は 429、"down" は 500、"hang" は返事をしない
let tokenMode: "ok" | "limit" | "down" | "hang" = "ok";
// "all" はどこからも返事をせず、"user" は「だれか」の確かめだけ返事をしない
let hang: false | "all" | "user" = false;
// true にすると、次の保存は中では済ませて、返事だけを落とす
let loseSaveAnswer = false;
// 印の更新を頼まれた回数
let refreshes = 0;
let invitedUser: User;
let otherUser: User;

function reset() {
  users.clear();
  profiles.clear();
  codes.clear();
  sessions.clear();
  nextLogin = "invited";
  down = false;
  limited = false;
  tokenMode = "ok";
  hang = false;
  loseSaveAnswer = false;
  refreshes = 0;
  invitedUser = { id: randomUUID(), email: "reader@example.com", invited: true };
  users.set(invitedUser.id, invitedUser);
  // ほかの人がすでに使っている ID
  otherUser = { id: randomUUID(), email: "other@example.com", invited: true };
  users.set(otherUser.id, otherUser);
  profiles.set(otherUser.id, { user_id: otherUser.id, nickname: "先にいる人", handle: "taken_id" });
}
reset();

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");

function makeSession(userId: string) {
  const sessionId = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({ sub: userId, role: "authenticated", aud: "authenticated", session_id: sessionId, iat: now, exp: now + 3600 }),
  );
  const accessToken = `${header}.${payload}.${b64url(randomBytes(32))}`;
  const refresh = b64url(randomBytes(24));
  sessions.set(accessToken, { userId, refresh });
  const user = users.get(userId)!;
  return {
    access_token: accessToken,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: refresh,
    user: userJson(user),
  };
}

function userJson(user: User) {
  return {
    id: user.id,
    aud: "authenticated",
    role: "authenticated",
    email: user.email,
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: {},
    created_at: new Date(0).toISOString(),
  };
}

function bearer(req: IncomingMessage): { token: string; userId: string } | null {
  const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const s = sessions.get(token);
  return s ? { token, userId: s.userId } : null;
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function send(res: ServerResponse, status: number, data?: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(data === undefined ? "" : JSON.stringify(data));
}

/** 本物と同じく、データの置き場の関数の答えは、返事の頭に載せる（本体は空） */
function answer(res: ServerResponse, data: unknown) {
  res.writeHead(204, { "x-answer": JSON.stringify(data) });
  res.end();
}

const OFFICIAL = /(booktown|ブックタウン|ぶっくたうん|運営|公式|スタッフ|admin|official|staff)/i;
// 本物の一覧の一部（画面の確かめに要る分だけ）
const SYSTEM = new Set(["settings", "login", "api", "search"]);

// 本物と同じく、自分の今の呼び名と ID は問題にしない
function problems(nickname: string, handle: string, selfId: string) {
  const n = cleanNickname(nickname);
  const h = handle.normalize("NFKC").toLowerCase();
  const mine = profiles.get(selfId);
  const nicknameP = mine?.nickname === n ? null : (nicknameProblem(n) ?? (OFFICIAL.test(n) ? "nickname_reserved" : null));
  let handleP =
    mine?.handle === h ? null : (handleProblem(h) ?? (OFFICIAL.test(h) ? "handle_reserved" : SYSTEM.has(h) ? "handle_system" : null));
  if (!handleP && [...profiles.values()].some((p) => p.handle === h && p.user_id !== selfId)) handleP = "handle_taken";
  return { n, h, nicknameP, handleP };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const path = url.pathname;
  try {
    // ── 確かめの道具から使う所 ──
    if (path === "/__mock/reset") {
      reset();
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/next-login") {
      const as = url.searchParams.get("as");
      nextLogin = as === "stranger" || as === "other" ? as : "invited";
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/limit") {
      const on = url.searchParams.get("on");
      limited = on === "1" ? "all" : on === "check" ? "check" : false;
      return send(res, 200, { ok: true });
    }
    // 前からある名前の行を、決まりを通さずに置く（あとで決まりが増えた時の確かめ用）
    if (path === "/__mock/seed") {
      profiles.set(invitedUser.id, {
        user_id: invitedUser.id,
        nickname: url.searchParams.get("nickname") ?? "",
        handle: url.searchParams.get("handle") ?? "",
      });
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/down") {
      down = url.searchParams.get("on") === "1";
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/token") {
      const as = url.searchParams.get("as");
      tokenMode = as === "limit" || as === "down" || as === "hang" ? as : "ok";
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/hang") {
      const on = url.searchParams.get("on");
      hang = on === "1" ? "all" : on === "user" ? "user" : false;
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/lose-save-answer") {
      loseSaveAnswer = true;
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/state") {
      return send(res, 200, { profiles: [...profiles.values()], sessions: sessions.size, refreshes });
    }
    if (hang === "all" || (hang === "user" && path === "/auth/v1/user")) return;
    if (down) return send(res, 500, { code: 500, msg: "down", message: "down" });

    // ── ログイン ──
    if (path === "/auth/v1/authorize") {
      const redirectTo = new URL(url.searchParams.get("redirect_to") ?? "");
      if (nextLogin === "stranger") {
        redirectTo.searchParams.set("error", "access_denied");
        redirectTo.searchParams.set("error_code", "signup_disabled");
        redirectTo.searchParams.set("error_description", "Signups not allowed for this instance");
      } else {
        const code = randomUUID();
        codes.set(code, { userId: (nextLogin === "other" ? otherUser : invitedUser).id, challenge: url.searchParams.get("code_challenge") ?? "" });
        redirectTo.searchParams.set("code", code);
      }
      res.writeHead(302, { location: redirectTo.toString() });
      return res.end();
    }
    if (path === "/auth/v1/token" && req.method === "POST") {
      const input = await body(req);
      const grant = url.searchParams.get("grant_type");
      if (grant === "pkce") {
        const entry = codes.get(String(input.auth_code));
        codes.delete(String(input.auth_code));
        const challenge = createHash("sha256").update(String(input.code_verifier)).digest("base64url");
        if (!entry || entry.challenge !== challenge) {
          return send(res, 400, { code: 400, error_code: "bad_code_verifier", msg: "invalid" });
        }
        return send(res, 200, makeSession(entry.userId));
      }
      if (grant === "refresh_token") {
        refreshes += 1;
        if (tokenMode === "hang") return;
        if (tokenMode === "down") return send(res, 500, { code: 500, msg: "down" });
        if (tokenMode === "limit") {
          return send(res, 429, { code: 429, error_code: "over_request_rate_limit", msg: "Request rate limit reached" });
        }
        const found = [...sessions.entries()].find(([, s]) => s.refresh === input.refresh_token);
        if (!found) return send(res, 400, { code: 400, error_code: "refresh_token_not_found", msg: "invalid" });
        sessions.delete(found[0]);
        return send(res, 200, makeSession(found[1].userId));
      }
      return send(res, 400, { code: 400, msg: "unsupported" });
    }
    if (path === "/auth/v1/user") {
      const who = bearer(req);
      if (!who) return send(res, 403, { code: 403, error_code: "session_not_found", msg: "Session not found" });
      return send(res, 200, userJson(users.get(who.userId)!));
    }
    if (path === "/auth/v1/logout") {
      const who = bearer(req);
      if (who) sessions.delete(who.token);
      res.writeHead(204);
      return res.end();
    }
    if (path === "/auth/v1/.well-known/jwks.json") return send(res, 200, { keys: [] });

    // ── 名前の表（本人の行だけが見える） ──
    if (path.startsWith("/rest/v1/")) {
      const who = bearer(req);
      if (!who) return send(res, 401, { code: "42501", message: "permission denied for table profiles" });
      if (path === "/rest/v1/profiles" && req.method === "GET") {
        const p = profiles.get(who.userId);
        const filter = url.searchParams.get("user_id");
        const rows = p && (!filter || filter === `eq.${who.userId}`) ? [{ nickname: p.nickname, handle: p.handle }] : [];
        return send(res, 200, rows);
      }
      if (
        (limited === "all" && (path.startsWith("/rest/v1/rpc/") || req.method !== "GET")) ||
        (limited === "check" && path === "/rest/v1/rpc/check_name")
      ) {
        return send(res, 429, { code: "PT429", message: "too_many", details: null, hint: null });
      }
      // 本物と同じく、名前の表には直に書けない（書くのは save_name から）
      if (path === "/rest/v1/profiles") {
        return send(res, 403, { code: "42501", message: "permission denied for table profiles" });
      }
      if (path === "/rest/v1/rpc/save_name" && req.method === "POST") {
        const input = await body(req);
        // 本物と同じく、変えない欄（null）は今の値を残し、初めて作る画面からの保存は、もうある名前を書き換えない
        const mine = profiles.get(who.userId);
        const nickname = String(input.nickname ?? mine?.nickname ?? "");
        const handle = String(input.handle ?? mine?.handle ?? "");
        const { n, h, nicknameP, handleP } = problems(nickname, handle, who.userId);
        if (input.first === true && mine) {
          return answer(res, { problem: mine.nickname === n && mine.handle === h ? null : "already_made" });
        }
        const problem = nicknameP ?? handleP;
        if (!problem) profiles.set(who.userId, { user_id: who.userId, nickname: n, handle: h });
        if (loseSaveAnswer) {
          loseSaveAnswer = false;
          return res.destroy();
        }
        return answer(res, { problem });
      }
      if (path === "/rest/v1/rpc/check_name" && req.method === "POST") {
        const input = await body(req);
        const { nicknameP, handleP } = problems(String(input.nickname ?? ""), String(input.handle ?? ""), who.userId);
        return answer(res, {
          nickname: input.nickname === null ? null : nicknameP,
          handle: input.handle === null ? null : handleP,
        });
      }
      if (path === "/rest/v1/rpc/first_free_handle" && req.method === "POST") {
        const input = await body(req);
        const candidates = Array.isArray(input.candidates) ? input.candidates.map(String) : [];
        if (candidates.length > 8) return answer(res, null);
        const free = candidates.find((c: string) => problems("x", c, who.userId).handleP === null) ?? null;
        return answer(res, free);
      }
    }
    send(res, 404, { message: "not found" });
  } catch (e) {
    send(res, 500, { message: String(e) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`見せかけの Supabase：http://127.0.0.1:${PORT}`);
});
