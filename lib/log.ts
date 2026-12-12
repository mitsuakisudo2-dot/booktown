// 失敗した時に、サーバーの記録へ「どこで・どの種類の失敗か」だけを残す。
// 人を招いた後に「入れない」と言われても、原因を追えるようにするため。
// 記録はだれでも読める所ではないが、念のため、メール・名前・ID・印・届いた文はどれも書かない。
// 書くのは、仕組みが決めた短い符号（失敗の種類）と、返事の番号だけ。

const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

export function logFailure(where: string, error?: unknown): void {
  const e = (typeof error === "object" && error !== null ? error : {}) as Record<string, unknown>;
  const code = typeof e.code === "string" && CODE.test(e.code) ? e.code : undefined;
  const status = typeof e.status === "number" ? e.status : undefined;
  const name = typeof e.name === "string" && CODE.test(e.name) ? e.name : undefined;
  console.error(JSON.stringify({ failure: where, code, status, name }));
}
