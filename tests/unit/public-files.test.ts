import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// 場面7 鍵と個人の情報を、公開の所に出さない。
// このリポジトリはだれでも読めるので、入れるファイルに鍵の形の字やメールの住所が無いかを見る。
// （この文の中の形は、字を分けて書き、このファイル自身に当たらないようにしている）

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\0")
  .filter((f) => f && !f.endsWith(".woff2") && !f.endsWith(".png") && f !== "pnpm-lock.yaml");

const read = (f: string) => readFileSync(f, "utf8");

const secretShapes: [string, RegExp][] = [
  ["Supabase の秘密の鍵", new RegExp("sb_" + "secret_")],
  ["JWT の形の鍵", new RegExp("ey" + "J[A-Za-z0-9_-]{10,}\\.ey" + "J[A-Za-z0-9_-]{10,}\\.")],
  ["秘密鍵", new RegExp("-----BEGIN [A-Z ]*PRIVATE" + " KEY-----")],
  ["Google の秘密の値", new RegExp("GOC" + "SPX-")],
  ["GitHub の鍵", new RegExp("(gh" + "p_|github_" + "pat_)[A-Za-z0-9]")],
];

describe("場面7 鍵と個人の情報を公開の所に出さない", () => {
  it("入れるファイルに、鍵の形の字が無い", () => {
    const found: string[] = [];
    for (const f of files) {
      const text = read(f);
      for (const [name, shape] of secretShapes) if (shape.test(text)) found.push(`${f}：${name}`);
    }
    expect(found).toEqual([]);
  });

  it("入れるファイルに、メールの住所が無い（noreply と例の住所を除く）", () => {
    const mail = new RegExp("[A-Za-z0-9._%+-]+" + "@" + "[A-Za-z0-9-]+\\.[A-Za-z.]{2,}", "g");
    const allowed = /^(noreply@|.*@example\.(com|org)$|.*@users\.noreply\.github\.com$)/;
    const found: string[] = [];
    for (const f of files) {
      for (const m of read(f).match(mail) ?? []) {
        if (!allowed.test(m) && !/\.(png|svg|woff2?)$/.test(m)) found.push(`${f}：${m}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("画面に届く環境の値（NEXT_PUBLIC_ で始まる物）を使わない", () => {
    const code = files.filter((f) => /\.(ts|tsx|mjs|js)$/.test(f) && !f.startsWith("tests/"));
    const found = code.filter((f) => read(f).includes("NEXT_" + "PUBLIC_"));
    expect(found).toEqual([]);
  });

  it("管理者の鍵（service_role）をアプリの中で使わない", () => {
    const code = files.filter((f) => /^(app|lib|components)\/|^proxy\.ts$/.test(f));
    const found = code.filter((f) => /service_role|SERVICE_ROLE/.test(read(f)));
    expect(found).toEqual([]);
  });

  it("環境の値のファイル（.env）を入れていない", () => {
    expect(files.filter((f) => /(^|\/)\.env/.test(f) && !f.endsWith(".env.example"))).toEqual([]);
  });
});
