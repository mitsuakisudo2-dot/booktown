import { describe, expect, it } from "vitest";
import { BOOKS, MOODS, handleCandidates, isDiceReading, rollNickname } from "@/lib/names/dice";
import { handleProblem, nicknameProblem } from "@/lib/names/rules";

function sequence(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length];
}

describe("サイコロの言葉", () => {
  it("すべての組み合わせが、呼び名にも ID にも使える形と長さ", () => {
    for (const m of MOODS) {
      for (const b of BOOKS) {
        expect(nicknameProblem(m.word + b.word)).toBeNull();
        expect(/[0-9０-９]/.test(m.word + b.word)).toBe(false);
        expect(handleProblem(`${m.reading}_${b.reading}`)).toBeNull();
      }
    }
  });

  it("同じ言葉や同じ読みが2度入っていない", () => {
    for (const list of [MOODS, BOOKS]) {
      expect(new Set(list.map((w) => w.word)).size).toBe(list.length);
      expect(new Set(list.map((w) => w.reading)).size).toBe(list.length);
    }
  });

  it("呼び名と、その読みの ID が組になって出る", () => {
    const rolled = rollNickname(sequence([0, 0]));
    expect(rolled).toEqual({ nickname: "月夜のしおり", reading: "tsukiyo_shiori" });
  });

  it("端の値でも表の外を選ばない", () => {
    const rolled = rollNickname(sequence([0.9999999, 0.9999999]));
    expect(rolled.nickname).toBe(MOODS.at(-1)!.word + BOOKS.at(-1)!.word);
  });
});

describe("ID の候補", () => {
  it("読みがあれば、まずその読み。そのあとは、ほかの組み合わせで、数字は付けない", () => {
    const list = handleCandidates("tsukiyo_shiori", sequence([0.1, 0.7, 0.3, 0.2, 0.9, 0.5, 0.6, 0.4]));
    expect(list[0]).toBe("tsukiyo_shiori");
    expect(new Set(list).size).toBe(list.length);
    for (const h of list) {
      expect(handleProblem(h)).toBeNull();
      expect(isDiceReading(h)).toBe(true);
    }
  });

  it("サイコロの言葉でない読みは使わない（人が打った字を ID の候補にしない）", () => {
    expect(isDiceReading("tsukiyo_shiori")).toBe(true);
    expect(isDiceReading("admin_shiori")).toBe(false);
    const list = handleCandidates("admin_shiori", Math.random);
    expect(list).not.toContain("admin_shiori");
    expect(list.every(isDiceReading)).toBe(true);
  });

  it("同じ値しか返さない乱数でも止まる", () => {
    const list = handleCandidates(null, () => 0);
    expect(list.length).toBeGreaterThan(0);
  });
});
