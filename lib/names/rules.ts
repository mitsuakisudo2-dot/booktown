// 名前の決まりのうち、画面ですぐ知らせるための分。
// 最後に決めるのはデータの置き場の側（supabase/migrations の profiles）で、
// ここは同じ決まりを先に見せるだけ。運営に見える言葉かどうかは置き場の側だけが見る。

export const NICKNAME_MAX = 20;
export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;

// 見えない字と、字の向きを変える字（置き場の側の private.clean_nickname と同じ並び）。
// まだ使い道が無くても、Unicode が「出さない」と決めている字は全部入れる。
const INVISIBLE =
  /[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u0600-\u0605\u061C\u06DD\u070F\u0890-\u0891\u08E2\u115F-\u1160\u17B4-\u17B5\u180B-\u180F\u200B-\u200C\u200E-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0\uFFF0-\uFFFC\u{110BD}\u{110CD}\u{13430}-\u{1343F}\u{13441}-\u{13442}\u{16FE4}\u{1BCA0}-\u{1BCA3}\u{1D159}\u{1D173}-\u{1D17A}\u{E0000}-\u{E00FF}\u{E01F0}-\u{E0FFF}]/gu;
const EDGE_SPACE =
  /^[\u0020\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+|[\u0020\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+$/gu;
// 字の形を足すだけで、それだけでは見えない字
const NOT_VISIBLE_ALONE =
  /[\u0020\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u200D\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u0300-\u036F\u20D0-\u20FF]/gu;

export type Problem =
  | "nickname_empty"
  | "nickname_long"
  | "nickname_reserved"
  | "handle_chars"
  | "handle_short"
  | "handle_long"
  | "handle_reserved"
  | "handle_system"
  | "handle_taken";

export type Problems = { nickname: Problem | null; handle: Problem | null };

export const PROBLEMS: readonly Problem[] = [
  "nickname_empty",
  "nickname_long",
  "nickname_reserved",
  "handle_chars",
  "handle_short",
  "handle_long",
  "handle_reserved",
  "handle_system",
  "handle_taken",
];

export const MESSAGES: Record<Problem, string> = {
  nickname_empty: "呼び名を入れてください",
  nickname_long: `呼び名は${NICKNAME_MAX}字までです`,
  nickname_reserved: "運営と見分けにくい言葉は使えません",
  handle_chars: "使えるのは英字・数字・_ だけです",
  handle_short: `ID は${HANDLE_MIN}字以上です`,
  handle_long: `ID は${HANDLE_MAX}字までです`,
  handle_reserved: "運営と見分けにくい言葉は使えません",
  handle_system: "アプリで使う言葉なので選べません",
  handle_taken: "この ID は使われています",
};

export function isProblem(value: unknown): value is Problem {
  return typeof value === "string" && (PROBLEMS as readonly string[]).includes(value);
}

/** 呼び名を整える（見えない字を外し、前後の空白を取る） */
export function cleanNickname(input: string): string {
  return input.replace(INVISIBLE, "").normalize("NFC").replace(EDGE_SPACE, "");
}

/** 字の数（絵文字も1つと数える置き場の側と同じ数え方） */
export function countChars(text: string): number {
  return [...text].length;
}

/** 呼び名の問題のうち、画面ですぐ分かる物（整えた後の呼び名を渡す） */
export function nicknameProblem(cleaned: string): Problem | null {
  if (cleaned.replace(NOT_VISIBLE_ALONE, "") === "") return "nickname_empty";
  if (countChars(cleaned) > NICKNAME_MAX) return "nickname_long";
  return null;
}

/** 打った ID をそろえる（全角を半角に、大文字を小文字に、頭の @ を外す） */
export function normalizeHandle(input: string): string {
  return input.normalize("NFKC").toLowerCase().replace(/^@+/, "");
}

/** ID の問題のうち、画面ですぐ分かる物（そろえた後の ID を渡す） */
export function handleProblem(handle: string): Problem | null {
  if (!/^[a-z0-9_]*$/.test(handle)) return "handle_chars";
  if (handle.length < HANDLE_MIN) return "handle_short";
  if (handle.length > HANDLE_MAX) return "handle_long";
  return null;
}

/** 頭文字の丸に出す1字（絵文字や結合した字も1つとして取る） */
export function initialOf(nickname: string): string {
  const segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
  for (const { segment } of segmenter.segment(nickname)) return segment;
  return "";
}
