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

let nextLogin: "invited" | "stranger" = "invited";
// true の間は、Supabase が落ちているふりをする（ログインと表の返事を 500 にする）
let down = false;
// true の間は、回数の上限に当たったふりをする（確かめと書き込みを 429 にする）
let limited = false;
let invitedUser: User;

function reset() {
  users.clear();
  profiles.clear();
  codes.clear();
  sessions.clear();
  nextLogin = "invited";
  down = false;
  limited = false;
  invitedUser = { id: randomUUID(), email: "reader@example.com", invited: true };
  users.set(invitedUser.id, invitedUser);
  // ほかの人がすでに使っている ID
  const other: User = { id: randomUUID(), email: "other@example.com", invited: true };
  users.set(other.id, other);
  profiles.set(other.id, { user_id: other.id, nickname: "先にいる人", handle: "taken_id" });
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

const OFFICIAL = /(booktown|ブックタウン|ぶっくたうん|運営|公式|スタッフ|admin|official|staff)/i;
// 本物の一覧の一部（画面の確かめに要る分だけ）
const SYSTEM = new Set(["settings", "login", "api", "search"]);

function problems(nickname: string, handle: string, selfId: string) {
  const n = cleanNickname(nickname);
  const h = handle.normalize("NFKC").toLowerCase();
  const nicknameP = nicknameProblem(n) ?? (OFFICIAL.test(n) ? "nickname_reserved" : null);
  let handleP = handleProblem(h) ?? (OFFICIAL.test(h) ? "handle_reserved" : SYSTEM.has(h) ? "handle_system" : null);
  if (!handleP && [...profiles.values()].some((p) => p.handle === h && p.user_id !== selfId)) handleP = "handle_taken";
  return { n, h, nicknameP, handleP };
}

// 本物と同じく、select が付いていれば書いた行を返す
function writeProfile(
  res: ServerResponse,
  userId: string,
  input: Record<string, unknown>,
  isNew: boolean,
  represent: boolean,
) {
  const { n, h, nicknameP, handleP } = problems(String(input.nickname ?? ""), String(input.handle ?? ""), userId);
  const p = nicknameP ?? (handleP === "handle_taken" ? null : handleP);
  if (p) return send(res, 400, { code: "23514", message: p, details: null, hint: null });
  if (handleP === "handle_taken") {
    return send(res, 409, {
      code: "23505",
      message: 'duplicate key value violates unique constraint "profiles_handle_key"',
      details: null,
      hint: null,
    });
  }
  if (isNew && profiles.has(userId)) {
    return send(res, 409, { code: "23505", message: 'duplicate key value violates unique constraint "profiles_pkey"' });
  }
  profiles.set(userId, { user_id: userId, nickname: n, handle: h });
  if (represent) return send(res, isNew ? 201 : 200, [{ user_id: userId }]);
  return send(res, isNew ? 201 : 204);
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
      nextLogin = url.searchParams.get("as") === "stranger" ? "stranger" : "invited";
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/limit") {
      limited = url.searchParams.get("on") === "1";
      return send(res, 200, { ok: true });
    }
    if (path === "/__mock/down") {
      down = url.searchParams.get("on") === "1";
      return send(res, 200, { ok: true });
    }
    if (down) return send(res, 500, { code: 500, msg: "down", message: "down" });
    if (path === "/__mock/state") {
      return send(res, 200, { profiles: [...profiles.values()], sessions: sessions.size });
    }

    // ── ログイン ──
    if (path === "/auth/v1/authorize") {
      const redirectTo = new URL(url.searchParams.get("redirect_to") ?? "");
      if (nextLogin === "stranger") {
        redirectTo.searchParams.set("error", "access_denied");
        redirectTo.searchParams.set("error_code", "signup_disabled");
        redirectTo.searchParams.set("error_description", "Signups not allowed for this instance");
      } else {
        const code = randomUUID();
        codes.set(code, { userId: invitedUser.id, challenge: url.searchParams.get("code_challenge") ?? "" });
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
      if (limited && (path.startsWith("/rest/v1/rpc/") || req.method !== "GET")) {
        return send(res, 429, { code: "PT429", message: "too_many", details: null, hint: null });
      }
      const represent = url.searchParams.has("select");
      if (path === "/rest/v1/profiles" && req.method === "POST") {
        return writeProfile(res, who.userId, await body(req), true, represent);
      }
      if (path === "/rest/v1/profiles" && req.method === "PATCH") {
        if (!profiles.has(who.userId) || url.searchParams.get("user_id") !== `eq.${who.userId}`) {
          return represent ? send(res, 200, []) : send(res, 204);
        }
        return writeProfile(res, who.userId, await body(req), false, represent);
      }
      if (path === "/rest/v1/rpc/check_name" && req.method === "POST") {
        const input = await body(req);
        const { nicknameP, handleP } = problems(String(input.nickname ?? ""), String(input.handle ?? ""), who.userId);
        return send(res, 200, { nickname: nicknameP, handle: handleP });
      }
      if (path === "/rest/v1/rpc/first_free_handle" && req.method === "POST") {
        const input = await body(req);
        const candidates = Array.isArray(input.candidates) ? input.candidates.map(String) : [];
        if (candidates.length > 10) return send(res, 200, null);
        const free = candidates.find((c: string) => problems("x", c, who.userId).handleP === null) ?? null;
        return send(res, 200, free);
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
