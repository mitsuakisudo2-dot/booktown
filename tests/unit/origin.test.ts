import { describe, expect, it } from "vitest";
import { appOrigin } from "@/lib/origin";

// ログインの戻り先に使う住所は、届いた住所をそのまま信じず、決まった住所と照らす（場面8・攻めの戻り先）

const vercel = {
  VERCEL: "1",
  VERCEL_BRANCH_URL: "booktown-git-main-booktown1.vercel.app",
  VERCEL_URL: "booktown-abc123-booktown1.vercel.app",
  VERCEL_PROJECT_PRODUCTION_URL: "booktown.page",
};

describe("ログインの戻り先の住所", () => {
  it("Vercel の上では、この公開の住所だけを https で返す", () => {
    expect(appOrigin("booktown-git-main-booktown1.vercel.app", "https", vercel)).toBe(
      "https://booktown-git-main-booktown1.vercel.app",
    );
    expect(appOrigin("BOOKTOWN-abc123-booktown1.vercel.app", "http", vercel)).toBe("https://booktown-abc123-booktown1.vercel.app");
  });

  it("Vercel の上で、ほかの住所（似せた住所を含む）は使わない", () => {
    for (const host of [
      "evil.example.com",
      "booktown-git-main-x-booktown1.vercel.app",
      "booktown-git-main-booktown1.vercel.app.evil.com",
      "localhost:3000",
      "",
      null,
    ]) {
      expect(appOrigin(host, "https", vercel), String(host)).toBeNull();
    }
  });

  it("住所の形でない物は、どこでも使わない", () => {
    for (const host of ["a b", "evil.com/path", "evil.com@x", "x\r\ny"]) {
      expect(appOrigin(host, "https", {}), host).toBeNull();
    }
  });

  it("Vercel の外（手元や確かめ）では、形だけを見て返す", () => {
    expect(appOrigin("localhost:3100", "http", {})).toBe("http://localhost:3100");
    expect(appOrigin("localhost:3100", "https", {})).toBe("https://localhost:3100");
  });
});
