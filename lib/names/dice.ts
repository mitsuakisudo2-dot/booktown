// サイコロの言葉。呼び名は「様子の言葉＋本にちなむ言葉」、ID はその読み。
// 読みは英小文字だけで、つないでも20字に収まる長さにする（確かめは tests/unit/dice.test.ts）。

export type Word = { readonly word: string; readonly reading: string };

export const MOODS: readonly Word[] = [
  { word: "月夜の", reading: "tsukiyo" },
  { word: "雨の日の", reading: "amenohi" },
  { word: "朝凪の", reading: "asanagi" },
  { word: "木漏れ日の", reading: "komorebi" },
  { word: "真夜中の", reading: "mayonaka" },
  { word: "静かな", reading: "shizukana" },
  { word: "窓辺の", reading: "madobe" },
  { word: "夢見る", reading: "yumemiru" },
  { word: "眠れない", reading: "nemurenai" },
  { word: "春風の", reading: "harukaze" },
  { word: "夕暮れの", reading: "yugure" },
  { word: "星降る", reading: "hoshifuru" },
  { word: "雪の日の", reading: "yukinohi" },
  { word: "日だまりの", reading: "hidamari" },
  { word: "小さな", reading: "chiisana" },
  { word: "旅する", reading: "tabisuru" },
];

export const BOOKS: readonly Word[] = [
  { word: "しおり", reading: "shiori" },
  { word: "文庫", reading: "bunko" },
  { word: "本棚", reading: "hondana" },
  { word: "余白", reading: "yohaku" },
  { word: "あとがき", reading: "atogaki" },
  { word: "挿絵", reading: "sashie" },
  { word: "古書", reading: "kosho" },
  { word: "活字", reading: "katsuji" },
  { word: "目次", reading: "mokuji" },
  { word: "読書灯", reading: "dokushoto" },
  { word: "物語", reading: "monogatari" },
  { word: "本の虫", reading: "honnomushi" },
  { word: "積ん読", reading: "tsundoku" },
  { word: "詩集", reading: "shishu" },
  { word: "図書館", reading: "toshokan" },
  { word: "古本屋", reading: "furuhonya" },
];

/** 0 以上 n 未満の数を1つ選ぶ（random は 0 以上 1 未満を返す） */
function pickIndex(n: number, random: () => number): number {
  return Math.min(n - 1, Math.floor(random() * n));
}

export type Rolled = { nickname: string; reading: string };

/** 呼び名を1つ作る。reading は同じ組み合わせの ID の形 */
export function rollNickname(random: () => number): Rolled {
  const mood = MOODS[pickIndex(MOODS.length, random)];
  const book = BOOKS[pickIndex(BOOKS.length, random)];
  return { nickname: mood.word + book.word, reading: `${mood.reading}_${book.reading}` };
}

/** 読みに合う呼び名の組み合わせか（サイコロの読みだけを ID の候補に使うため） */
export function isDiceReading(reading: string): boolean {
  const [mood, book, ...rest] = reading.split("_");
  return (
    rest.length === 0 &&
    MOODS.some((m) => m.reading === mood) &&
    BOOKS.some((b) => b.reading === book)
  );
}

/**
 * ID の候補を順に並べる。読みがあれば、まずその読み、次に数字を足した形。
 * そのあとは、ほかの組み合わせ。使われているかは呼ぶ側が確かめる。
 */
export function handleCandidates(reading: string | null, random: () => number, count = 8): string[] {
  const out: string[] = [];
  if (reading && isDiceReading(reading)) {
    out.push(reading);
    for (let i = 0; i < 3; i++) {
      const withNumber = `${reading}${10 + pickIndex(90, random)}`;
      if (withNumber.length <= 20) out.push(withNumber);
    }
  }
  for (let tries = 0; out.length < count && tries < count * 10; tries++) {
    const r = rollNickname(random).reading;
    if (!out.includes(r)) out.push(r);
  }
  return out.slice(0, count);
}
