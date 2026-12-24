import { describe, expect, it, vi } from "vitest";
import { logFailure } from "@/lib/log";

// 失敗の記録には、種類の符号と返事の番号だけを書き、届いた文や人の情報は書かない（場面7）

describe("失敗の記録", () => {
  function written(error?: unknown): string {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logFailure("場所", error);
    const out = spy.mock.calls.map((c) => c.join(" ")).join("\n");
    spy.mockRestore();
    return out;
  }

  it("種類の符号と番号だけを書く", () => {
    const out = written({ code: "flow_state_expired", status: 400, name: "AuthApiError", message: "a@example.com" });
    expect(JSON.parse(out)).toEqual({ failure: "場所", code: "flow_state_expired", status: 400, name: "AuthApiError" });
  });

  it("文の中身・メール・符号でない物は書かない", () => {
    const out = written({ code: "<script>a@example.com</script>", message: "tsukiyo_shiori", details: "x" });
    expect(out).not.toContain("example.com");
    expect(out).not.toContain("tsukiyo");
    expect(out).not.toContain("script");
  });

  it("失敗の中身が無くても落ちない", () => {
    expect(JSON.parse(written())).toEqual({ failure: "場所" });
    expect(JSON.parse(written("ただの文"))).toEqual({ failure: "場所" });
  });
});
