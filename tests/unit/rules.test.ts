import { describe, expect, it } from "vitest";
import {
  MESSAGES,
  PROBLEMS,
  cleanNickname,
  handleProblem,
  initialOf,
  nicknameProblem,
  normalizeHandle,
} from "@/lib/names/rules";

const cp = (...codes: number[]) => String.fromCodePoint(...codes);

describe("場面2 入れた字が仕掛けとして動かない：呼び名を整える", () => {
  it("字の向きを変える字と見えない字を外す", () => {
    const typed = `${cp(0x202e)}月夜${cp(0x200b)}の${cp(0x2066)}しおり${cp(0xfeff)}`;
    expect(cleanNickname(typed)).toBe("月夜のしおり");
  });

  it("改行やタブを外す", () => {
    expect(cleanNickname("月夜\nの\tしおり")).toBe("月夜のしおり");
  });

  it("前後の空白（全角を含む）を取り、間の空白は残す", () => {
    expect(cleanNickname(`${cp(0x3000)} 月夜 しおり ${cp(0x3000)}`)).toBe("月夜 しおり");
  });

  it("絵文字をつなぐ字と、漢字の形を選ぶ字は残す", () => {
    const family = cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    const kanjiWithSelector = cp(0x8fbb, 0xe0100);
    expect(cleanNickname(family)).toBe(family);
    expect(cleanNickname(kanjiWithSelector)).toBe(kanjiWithSelector);
  });

  it("HTML や SQL に見える字も、ただの字のまま残す（出す時に字として出す）", () => {
    expect(cleanNickname("<b>しおり</b>")).toBe("<b>しおり</b>");
    expect(cleanNickname("'); drop table x;--")).toBe("'); drop table x;--");
  });
});

describe("呼び名の長さ", () => {
  it("空や、見えない字だけは空と数える", () => {
    expect(nicknameProblem("")).toBe("nickname_empty");
    expect(nicknameProblem(cleanNickname(cp(0x200d, 0xfe0f, 0x3000)))).toBe("nickname_empty");
  });

  it("Unicode が「出さない」と決めている字は、どの1字だけでも空と数える", () => {
    const passed: string[] = [];
    for (let i = 1; i <= 0x10ffff; i++) {
      if (i >= 0xd800 && i <= 0xdfff) continue;
      const c = cp(i);
      if (!/\p{Default_Ignorable_Code_Point}|\p{Cf}|\p{Cc}|\p{Z}/u.test(c)) continue;
      if (nicknameProblem(cleanNickname(c)) !== "nickname_empty") passed.push(i.toString(16));
    }
    expect(passed).toEqual([]);
  });

  it("中身の無い音符の字・空きを表す古い文字・置き換えの印だけの名前も空と数える", () => {
    for (const c of [0x1d159, 0xfffc, 0x13441, 0x13442, 0x16fe4]) {
      expect(nicknameProblem(cleanNickname(cp(c))), c.toString(16)).toBe("nickname_empty");
    }
  });

  it("20字まではよく、21字は長すぎる", () => {
    expect(nicknameProblem("あ".repeat(20))).toBeNull();
    expect(nicknameProblem("あ".repeat(21))).toBe("nickname_long");
  });

  it("絵文字1つは1字と数える（置き場の側と同じ数え方）", () => {
    expect(nicknameProblem(cp(0x1f4da).repeat(20))).toBeNull();
  });
});

describe("ID の形", () => {
  it("全角・大文字・頭の @ をそろえる", () => {
    expect(normalizeHandle("@Ｔｓｕｋｉｙｏ_Shiori")).toBe("tsukiyo_shiori");
  });

  it("英小文字・数字・_ で3〜20字だけ", () => {
    expect(handleProblem("tsukiyo_shiori")).toBeNull();
    expect(handleProblem("ab")).toBe("handle_short");
    expect(handleProblem("a".repeat(21))).toBe("handle_long");
    expect(handleProblem("shi-ori")).toBe("handle_chars");
    expect(handleProblem("しおり")).toBe("handle_chars");
    expect(handleProblem("shi ori")).toBe("handle_chars");
  });
});

describe("知らせる言葉", () => {
  it("問題の名前ごとに、言葉が1つずつある", () => {
    for (const p of PROBLEMS) expect(MESSAGES[p]).toBeTruthy();
  });
});

describe("頭文字の丸", () => {
  it("最初の1字を取り、絵文字も欠けずに取る", () => {
    expect(initialOf("月夜のしおり")).toBe("月");
    const family = cp(0x1f468, 0x200d, 0x1f469);
    expect(initialOf(`${family}読書`)).toBe(family);
  });
});
