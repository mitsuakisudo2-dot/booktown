"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { checkName, rollHandle, saveName } from "@/app/actions";
import { rollNickname, type Rolled } from "@/lib/names/dice";
import {
  HANDLE_MAX,
  HANDLE_MIN,
  MESSAGES,
  cleanNickname,
  handleProblem,
  nicknameProblem,
  normalizeHandle,
  type Problem,
  type Problems,
} from "@/lib/names/rules";

// 呼び名と ID の欄。名前を作る画面と、変える画面で使う。
// 字の種類や長さはすぐに、運営に見える言葉か・ID が使われているかは少し待ってサーバーに聞いて知らせる。

const CHECK_DELAY_MS = 350;
// ID が短すぎる事は、打っている途中によくあるので、手が止まってから知らせる
const SHORT_DELAY_MS = 900;
// 打っている途中の確かめが回数の上限に当たったら、しばらく聞かない（知らせも出さない）。
// その間は、保存の時にデータの置き場の側が確かめる
const CHECK_PAUSE_MS = 60_000;

type Checked = { nickname: string; handle: string; problems: Problems };

function cryptoRandom(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

function Dice() {
  return (
    <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="30" height="30" rx="7" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="11.5" cy="11.5" r="2.8" fill="currentColor" />
      <circle cx="18" cy="18" r="2.8" fill="currentColor" />
      <circle cx="24.5" cy="24.5" r="2.8" fill="currentColor" />
    </svg>
  );
}

export default function NameForm({
  submitLabel,
  owner,
  initial,
}: {
  submitLabel: string;
  /** この画面を開いた時に入っていた人。保存の時に、今の人と同じかをサーバーで見る */
  owner: string;
  /** 今の名前。無ければ、初めて作る画面 */
  initial?: { nickname: string; handle: string };
}) {
  const [nickname, setNickname] = useState(initial?.nickname ?? "");
  const [handle, setHandle] = useState(initial?.handle ?? "");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [rolled, setRolled] = useState<Rolled | null>(null);
  // 失敗の知らせ：うまくいかなかった時、回数が多すぎる時、別の人に入り直していた時、
  // もう名前を作ってあった時で言葉を変える
  const [failure, setFailure] = useState<null | "failed" | "too_many" | "switched" | "already_made">(null);
  // サイコロで決まった物。目で見えない人にも分かるよう、読み上げに知らせる
  const [announced, setAnnounced] = useState("");
  const [rollingHandle, setRollingHandle] = useState(false);
  const [settledHandle, setSettledHandle] = useState(initial?.handle ?? "");
  const [saving, startSaving] = useTransition();
  const composing = useRef(false);
  const checksPausedUntil = useRef(0);
  // ID の欄に自分で打った回数。サイコロの返事を待つ間に打ったかを見る
  const handleEdits = useRef(0);
  // 止めていた間が明けたら、今の欄の中身でもう一度聞く
  const [resumed, setResumed] = useState(0);
  // 送ったのに、保存できたか分からないままの欄。置き場の側ではもう変わっているかもしれない
  const [unsure, setUnsure] = useState({ nickname: false, handle: false });
  const nicknameInput = useRef<HTMLInputElement>(null);
  const handleInput = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const cleaned = cleanNickname(nickname);
  const nicknameEmpty = nicknameProblem(cleaned) === "nickname_empty";
  const handleEmpty = handle === "";
  // 変えていない欄は送らない（この画面を開いた後に、ほかの画面で変えた値を、前の値に戻さないように）。
  // ただし、保存できたか分からない欄は、開いた時の値に打ち直しても、その値を送る
  const sentNickname = initial && !unsure.nickname && cleaned === initial.nickname ? null : cleaned;
  const sentHandle = initial && !unsure.handle && handle === initial.handle ? null : handle;

  // サーバーの答えは、今の欄の中身に対する物だけを使う
  const fresh = checked && checked.nickname === cleaned && checked.handle === handle ? checked.problems : null;

  const localNickname = nicknameEmpty ? null : nicknameProblem(cleaned);
  const localHandle = handleEmpty ? null : handleProblem(handle);
  const shownNickname: Problem | null = nicknameEmpty
    ? null
    : (localNickname ?? (fresh?.nickname === "nickname_empty" ? null : (fresh?.nickname ?? null)));
  const shownHandle: Problem | null = handleEmpty
    ? null
    : localHandle && (localHandle !== "handle_short" || settledHandle === handle)
      ? localHandle
      : localHandle === "handle_short"
        ? null
        : (fresh?.handle ?? null);

  const blocked = nicknameEmpty || handleEmpty || localNickname !== null || localHandle !== null;
  const ready = !blocked && shownNickname === null && shownHandle === null;
  // 待つ間は、押しても何もしない。disabled にすると、押した人の今いる所（フォーカス）が消えるので、aria-disabled で伝える
  const waiting = saving || rollingHandle;

  useEffect(() => {
    const timer = setTimeout(() => setSettledHandle(handle), SHORT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [handle]);

  useEffect(() => {
    if (cleaned === "" && handle === "") return;
    if (Date.now() < checksPausedUntil.current) return;
    let stale = false;
    const timer = setTimeout(async () => {
      // 確かめに失敗しても、打った字はそのまま。保存の時にもう一度確かめる
      const result = await checkName(sentNickname, sentHandle, owner).catch(() => null);
      if (stale || !result) return;
      if ("error" in result) {
        if (result.error === "signed_out") router.replace("/?e=expired");
        else if (result.error === "switched") setFailure("switched");
        else if (result.error === "too_many") {
          checksPausedUntil.current = Date.now() + CHECK_PAUSE_MS;
          setTimeout(() => setResumed((n) => n + 1), CHECK_PAUSE_MS + 50);
        }
        return;
      }
      setChecked({ nickname: cleaned, handle, problems: result });
    }, CHECK_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [cleaned, handle, sentNickname, sentHandle, owner, router, resumed]);

  function onRollNickname() {
    if (saving) return;
    const next = rollNickname(cryptoRandom);
    setNickname(next.nickname);
    setRolled(next);
    setAnnounced(`呼び名：${next.nickname}`);
    setFailure(null);
  }

  async function onRollHandle() {
    if (waiting) return;
    setRollingHandle(true);
    setFailure(null);
    const editsBefore = handleEdits.current;
    try {
      const reading = rolled && rolled.nickname === nickname ? rolled.reading : null;
      const result = await rollHandle(reading).catch(() => ({ error: "failed" as const }));
      if ("error" in result) {
        if (result.error === "signed_out") router.replace("/?e=expired");
        else setFailure(result.error);
        return;
      }
      // 待つ間に自分で打っていたら、打った字を残す
      if (handleEdits.current === editsBefore) {
        setHandle(result.handle);
        setAnnounced(`ID：${result.handle}`);
      }
    } finally {
      setRollingHandle(false);
    }
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || waiting) return;
    setFailure(null);
    setAnnounced("");
    const failed = () => {
      setFailure("failed");
      setUnsure({ nickname: sentNickname !== null, handle: sentHandle !== null });
    };
    startSaving(async () => {
      let result: Awaited<ReturnType<typeof saveName>> | undefined;
      try {
        result = await saveName(sentNickname, sentHandle, owner, !initial);
      } catch (e) {
        // 「わたし」へ移る合図は、そのまま Next に渡す
        if (e && typeof e === "object" && "digest" in e && String(e.digest).startsWith("NEXT_REDIRECT")) throw e;
        failed();
        return;
      }
      if (!result) return;
      if ("error" in result) {
        if (result.error === "signed_out") router.replace("/?e=expired");
        else if (result.error === "failed") failed();
        else setFailure(result.error);
        return;
      }
      setChecked({ nickname: cleaned, handle, problems: result.problems });
      // 直す欄へ移す
      (result.problems.nickname ? nicknameInput : handleInput).current?.focus();
    });
  }

  let reason: string | null = null;
  if (!ready && !waiting) {
    if (nicknameEmpty || handleEmpty) reason = "呼び名と ID を入れると押せます";
    else if (shownNickname || shownHandle) reason = "上の知らせのとおりに直すと押せます";
  }

  return (
    <form className="name-form" onSubmit={onSubmit} noValidate>
      <label className="label" htmlFor="nickname">
        呼び名
      </label>
      <div className="row">
        <div className={shownNickname ? "field invalid" : "field"}>
          <input
            ref={nicknameInput}
            id="nickname"
            name="nickname"
            type="text"
            value={nickname}
            readOnly={saving}
            onChange={(e) => {
              setNickname(e.target.value);
              setFailure(null);
            }}
            autoComplete="off"
            enterKeyHint="next"
            onKeyDown={(e) => {
              // 「次へ」で ID の欄へ。変換を決める Enter（Safari は 229 で届く）では動かさない
              if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              handleInput.current?.focus();
            }}
            aria-invalid={shownNickname ? true : undefined}
            aria-describedby="nickname-message"
          />
        </div>
        <button
          className="dice"
          type="button"
          onClick={onRollNickname}
          aria-disabled={saving || undefined}
          aria-label="呼び名をサイコロで決める"
        >
          <Dice />
        </button>
      </div>
      <p id="nickname-message" className="hint error" aria-live="polite">
        {shownNickname ? MESSAGES[shownNickname] : ""}
      </p>

      <label className="label" htmlFor="handle">
        ID
      </label>
      <div className="row">
        <div className={shownHandle ? "field invalid" : "field"}>
          <span className="at" aria-hidden="true">
            @
          </span>
          <input
            ref={handleInput}
            id="handle"
            name="handle"
            type="text"
            value={handle}
            readOnly={saving}
            onChange={(e) => {
              const value = e.target.value;
              handleEdits.current += 1;
              setHandle(composing.current ? value : normalizeHandle(value));
              setFailure(null);
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(e) => {
              composing.current = false;
              setHandle(normalizeHandle(e.currentTarget.value));
            }}
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-invalid={shownHandle ? true : undefined}
            aria-describedby="handle-message"
          />
        </div>
        <button
          className="dice"
          type="button"
          onClick={onRollHandle}
          aria-disabled={waiting || undefined}
          aria-label="ID をサイコロで決める"
        >
          <Dice />
        </button>
      </div>
      <p id="handle-message" className={shownHandle ? "hint error" : "hint"} aria-live="polite">
        {shownHandle ? MESSAGES[shownHandle] : `英字・数字・_ で${HANDLE_MIN}〜${HANDLE_MAX}字`}
      </p>

      <p className="read-aloud" role="status">
        {saving ? "保存しています" : announced}
      </p>

      <div className="submit">
        <button className="btn fill wide" type="submit" disabled={!ready} aria-disabled={waiting || undefined}>
          {submitLabel}
        </button>
        {failure ? (
          <p className="reason error" role="alert">
            {failure === "too_many" ? (
              <>
                続けて何度も試したので、少し止めています。
                <wbr />
                しばらくしてからお試しください
              </>
            ) : failure === "switched" ? (
              <>
                ほかのアカウントに入り直したので、保存していません。
                <wbr />
                <Link href="/">開き直す</Link>
              </>
            ) : failure === "already_made" ? (
              <>
                名前は、もう作ってあります。
                <wbr />
                <Link href="/me/edit">変える</Link>
              </>
            ) : (
              <>
                うまくいきませんでした。
                <wbr />
                もう一度お試しください
              </>
            )}
          </p>
        ) : saving ? (
          <p className="reason slow">
            保存しています
          </p>
        ) : (
          reason && <p className="reason">{reason}</p>
        )}
      </div>
    </form>
  );
}
