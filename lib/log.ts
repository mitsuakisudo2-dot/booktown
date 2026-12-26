// 失敗した時に、サーバーの記録へ「どこで・どの種類の失敗か」だけを残す。
// 人を招いた後に「入れない」と言われても、原因を追えるようにするため。
// 記録はだれでも読める所ではないが、念のため、メール・名前・ID・印・届いた文はどれも書かない。
// 書くのは、仕組みが決めた短い符号（失敗の種類）と、返事の番号だけ。

const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

export type FailureKind = { code?: string; status?: number; name?: string };

/** 失敗から、記録に書いてよい所だけを取り出す */
export function describeFailure(error: unknown): FailureKind {
  const e = (typeof error === "object" && error !== null ? error : {}) as Record<string, unknown>;
  return {
    code: typeof e.code === "string" && CODE.test(e.code) ? e.code : undefined,
    status: typeof e.status === "number" ? e.status : undefined,
    name: typeof e.name === "string" && CODE.test(e.name) ? e.name : undefined,
  };
}

export function logFailure(where: string, error?: unknown): void {
  console.error(JSON.stringify({ failure: where, ...describeFailure(error) }));
}

/** 投げ直す失敗。元の失敗の種類（符号と番号）だけを引き継ぐ */
export function failureOf(message: string, error: unknown): Error {
  const kind = Object.entries(describeFailure(error)).filter(([, v]) => v !== undefined);
  return Object.assign(new Error(message), Object.fromEntries(kind));
}
