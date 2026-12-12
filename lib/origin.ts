// ログインの戻り先に使う「このアプリの住所」を決める。
// 届いた要求の住所（host）は書き換えられうるので、Vercel の上では、Vercel が教える
// この公開の住所（ブランチの住所・この公開だけの住所・本番の住所）と照らし、合わなければ使わない。
// Vercel の外（手元や確かめ）と、Vercel が住所を教えない設定の時は、形だけを見る。
// どちらの時も、Supabase の「戻ってよい所」の一覧が、もう一段で断る。

type Env = Record<string, string | undefined>;

const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/;

export function appOrigin(host: string | null, proto: string | null, env: Env): string | null {
  const h = (host ?? "").toLowerCase();
  if (!HOST.test(h)) return null;

  if (env.VERCEL === "1") {
    const allowed = [env.VERCEL_BRANCH_URL, env.VERCEL_URL, env.VERCEL_PROJECT_PRODUCTION_URL]
      .filter((v): v is string => Boolean(v))
      .map((v) => v.toLowerCase());
    return allowed.includes(h) ? `https://${h}` : null;
  }

  return `${proto === "https" ? "https" : "http"}://${h}`;
}
