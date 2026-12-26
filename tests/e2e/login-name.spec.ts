import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

// 画面を通しで触る確かめ。見せかけの Supabase（tests/e2e/mock-supabase.ts）を相手にする。
// 名前の決まりそのものは tests/db で確かめ、ここでは画面の動きと守りを見る。

const MOCK = "http://127.0.0.1:54399";
const SHOTS = "e2e-screens";

// 守り（CSP）に止められた物や、画面の失敗が無いかを、どの確かめでも見張る。
// ブラウザの入れ物（context）に付けて、あとから開いた画面も全部見る
let problems: string[] = [];

function watch(context: BrowserContext) {
  context.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  context.on("weberror", (e) => problems.push(String(e.error())));
  context.on("dialog", (d) => {
    problems.push(`ダイアログが出た：${d.message()}`);
    void d.dismiss();
  });
}

/** 別のブラウザ（アプリの中の画面など）のふりをした入れ物。見張りも付ける */
async function openAs(browser: Browser, userAgent: string): Promise<BrowserContext> {
  const context = await browser.newContext({ userAgent });
  watch(context);
  return context;
}

test.beforeEach(async ({ context, request }) => {
  await request.get(`${MOCK}/__mock/reset`);
  problems = [];
  watch(context);
});

test.afterEach(() => {
  expect(problems).toEqual([]);
});

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Google で入る" }).click();
}

async function createName(page: Page, nickname: string, handle: string) {
  await page.getByLabel("呼び名", { exact: true }).fill(nickname);
  await page.getByLabel("ID", { exact: true }).fill(handle);
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
}

test("入る → 名前を作る（サイコロ）→ わたし", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "BookTown" })).toBeVisible();

  await signIn(page);
  await expect(page).toHaveURL(/\/name$/);
  await expect(page.getByRole("heading", { name: "名前を作る" })).toBeVisible();

  // 欄は空っぽで始まり、「はじめる」は押せない（理由を1行出す）
  await expect(page.getByLabel("呼び名", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "はじめる" })).toBeDisabled();
  await expect(page.getByText("呼び名と ID を入れると押せます")).toBeVisible();

  // 呼び名のサイコロの直後に ID のサイコロを押すと、その読みになる
  await page.getByRole("button", { name: "呼び名をサイコロで決める" }).click();
  const nickname = await page.getByLabel("呼び名", { exact: true }).inputValue();
  expect(nickname).not.toBe("");
  expect(nickname).not.toMatch(/[0-9]/);
  await page.getByRole("button", { name: "ID をサイコロで決める" }).click();
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue(/^[a-z]+_[a-z]+$/);
  const handle = await page.getByLabel("ID", { exact: true }).inputValue();

  await expect(page.getByRole("button", { name: "はじめる" })).toBeEnabled();
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole("heading", { name: "わたし" })).toBeVisible();
  await expect(page.getByText(nickname, { exact: true })).toBeVisible();
  await expect(page.getByText(`@${handle}`, { exact: true })).toBeVisible();
});

test("場面6 途中でやめても、次は続きから", async ({ page, context }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/name$/);

  // 名前を作らずに閉じて、開き直すと、また名前を作る画面
  await page.close();
  const again = await context.newPage();
  await again.goto("/");
  await expect(again).toHaveURL(/\/name$/);

  await createName(again, "月夜のしおり", "tsukiyo_shiori");

  // 作った後は、開き直しても名前が残り、名前を作る画面には戻らない
  await again.reload();
  await expect(again.getByText("月夜のしおり", { exact: true })).toBeVisible();
  await again.goto("/name");
  await expect(again).toHaveURL(/\/me$/);
  await again.goto("/");
  await expect(again).toHaveURL(/\/me$/);
});

test("呼び名と ID を変える", async ({ page }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");

  await page.getByRole("link", { name: "呼び名と ID を変える" }).click();
  await expect(page).toHaveURL(/\/me\/edit$/);
  await expect(page.getByLabel("呼び名", { exact: true })).toHaveValue("月夜のしおり");
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("tsukiyo_shiori");

  await page.getByLabel("呼び名", { exact: true }).fill("雨の日の文庫");
  await page.getByLabel("ID", { exact: true }).fill("Amenohi_Bunko");
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("amenohi_bunko");
  await page.getByRole("button", { name: "変える" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText("雨の日の文庫", { exact: true })).toBeVisible();
  await expect(page.getByText("@amenohi_bunko", { exact: true })).toBeVisible();

  // 戻る（‹）で、変えずに「わたし」へ
  await page.getByRole("link", { name: "呼び名と ID を変える" }).click();
  await page.getByRole("link", { name: "わたしに戻る" }).click();
  await expect(page).toHaveURL(/\/me$/);
});

test("場面1 使われている ID は、その場で知らせ、保存できない", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("しおり");
  await page.getByLabel("ID", { exact: true }).fill("taken_id");
  await expect(page.getByText("この ID は使われています")).toBeVisible();
  await expect(page.getByRole("button", { name: "はじめる" })).toBeDisabled();
  await expect(page.getByText("上の知らせのとおりに直すと押せます")).toBeVisible();
  await expect(page.getByLabel("ID", { exact: true })).toHaveAttribute("aria-invalid", "true");
});

test("場面2 入れた字が仕掛けとして動かない", async ({ page }) => {
  await signIn(page);
  await createName(page, "<b>太字</b><i>x</i>", "html_like");
  const nickname = page.locator(".nickname");
  await expect(nickname).toHaveText("<b>太字</b><i>x</i>");
  await expect(nickname.locator("b, i")).toHaveCount(0);
});

test("場面5 招いていない人には、招待した人だけと伝え、ほかは何も言わない", async ({ page, request }) => {
  await request.get(`${MOCK}/__mock/next-login?as=stranger`);
  await signIn(page);
  await expect(page).toHaveURL(/\/\?e=invite$/);
  await expect(page.getByText("いまは招待した人だけが入れます")).toBeVisible();
  await expect(page.getByRole("button", { name: "Google で入る" })).toHaveCount(0);
  await page.getByRole("link", { name: "戻る" }).click();
  await expect(page.getByRole("button", { name: "Google で入る" })).toBeVisible();
  // 名前の画面には入れない
  await page.goto("/name");
  await expect(page).toHaveURL(/\/$/);
});

test("場面8 運営に見える言葉は、その場で知らせる", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("BookTown運営");
  await page.getByLabel("ID", { exact: true }).fill("booktown_staff");
  await expect(page.getByText("運営と見分けにくい言葉は使えません")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "はじめる" })).toBeDisabled();
});

test("ID に使えない字は、すぐに知らせる", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("ID", { exact: true }).fill("shi-ori");
  await expect(page.getByText("使えるのは英字・数字・_ だけです")).toBeVisible();
  // 全角や大文字、頭の @ はそろえる
  await page.getByLabel("ID", { exact: true }).fill("@ＳＨＩＯＲＩ");
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("shiori");
});

test("ログアウトすると、この端末では入っていない状態に戻り、前の印では入れない", async ({ page, context }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  const before = await context.cookies();

  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "Google で入る" })).toBeVisible();
  await page.goto("/me");
  await expect(page).toHaveURL(/\/$/);

  // ログアウトの前の印を持ち込んでも、入れない
  await context.addCookies(before);
  await page.goto("/me");
  await expect(page).toHaveURL(/\/$/);
});

test("場面4 ログインの印は、画面の JavaScript から読めない", async ({ page, context }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/name$/);
  const auth = (await context.cookies()).filter((c) => c.name.startsWith("sb-"));
  expect(auth.length).toBeGreaterThan(0);
  for (const c of auth) {
    expect(c.httpOnly, c.name).toBe(true);
    expect(c.sameSite, c.name).toBe("Lax");
  }
  expect(await page.evaluate(() => document.cookie)).not.toContain("sb-");
});

test("どの画面にも守りの返事（CSP など）が付く", async ({ page }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  for (const path of ["/?e=invite", "/me", "/me/edit", "/name", "/no-such-page"]) {
    const res = await page.goto(path);
    const headers = res!.headers();
    expect(headers["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("same-origin");
  }
  // 見つからないページは、ブラウザが「404 が返った」とコンソールに書くので、それだけは外す
  problems = problems.filter((p) => !p.includes("status of 404"));
});

test("Google から戻る所は、ほかの場所へ飛ばされない", async ({ page }) => {
  await page.goto("/auth/callback?code=wrong&next=https://example.com/");
  await expect(page).toHaveURL(/\/\?e=failed$/);
  await expect(page.getByText("うまく入れませんでした。もう一度お試しください")).toBeVisible();
});

test.describe("画面の絵（幅 320 と 390）", () => {
  for (const width of [320, 390]) {
    test(`幅 ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.goto("/");
      await page.screenshot({ path: `${SHOTS}/${width}_1_入口.png` });
      await page.goto("/?e=invite");
      await page.screenshot({ path: `${SHOTS}/${width}_2_招いていない人.png` });

      await signIn(page);
      await expect(page).toHaveURL(/\/name$/);
      await page.screenshot({ path: `${SHOTS}/${width}_3_名前を作る_空.png` });

      await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
      await page.getByLabel("ID", { exact: true }).fill("taken_id");
      await expect(page.getByText("この ID は使われています")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/${width}_4_名前を作る_使われているID.png` });

      await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
      await expect(page.getByText("英字・数字・_ で3〜20字")).toBeVisible();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${SHOTS}/${width}_5_名前を作る_入れた後.png` });

      await page.getByRole("button", { name: "はじめる" }).click();
      await expect(page).toHaveURL(/\/me$/);
      await page.screenshot({ path: `${SHOTS}/${width}_6_わたし.png` });

      await page.getByRole("link", { name: "呼び名と ID を変える" }).click();
      await expect(page).toHaveURL(/\/me\/edit$/);
      await page.screenshot({ path: `${SHOTS}/${width}_7_呼び名とIDを変える.png` });
    });
  }
});

test("端末の暗い設定の時の絵（幅 390）", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/");
  await page.screenshot({ path: `${SHOTS}/390_暗い_1_入口.png` });
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByLabel("ID", { exact: true }).fill("taken_id");
  await expect(page.getByText("この ID は使われています")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/390_暗い_2_名前を作る.png` });
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await page.screenshot({ path: `${SHOTS}/390_暗い_3_わたし.png` });
});

test("ID が短すぎる事は、手が止まってから知らせる", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("しおり");
  await page.getByLabel("ID", { exact: true }).fill("ab");
  await expect(page.getByText("ID は3字以上です")).toBeVisible();
  await expect(page.getByRole("button", { name: "はじめる" })).toBeDisabled();
});

test("場面6 Supabase に届かない時も、打った字は消えず、もう一度押せば進める", async ({ page, request }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await page.waitForTimeout(600);
  await request.get(`${MOCK}/__mock/down?on=1`);
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page.getByText("うまくいきませんでした。もう一度お試しください")).toBeVisible();
  await expect(page).toHaveURL(/\/name$/);
  await expect(page.getByLabel("呼び名", { exact: true })).toHaveValue("月夜のしおり");
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("tsukiyo_shiori");

  await request.get(`${MOCK}/__mock/down?on=0`);
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
});

test("画面を開く時に Supabase に届かなければ、入口へ戻さず、読み込み直しを出す", async ({ page, request }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await request.get(`${MOCK}/__mock/down?on=1`);
  await page.goto("/me");
  await expect(page.getByText("うまく読み込めませんでした")).toBeVisible();
  await expect(page).toHaveURL(/\/me$/);
  await request.get(`${MOCK}/__mock/down?on=0`);
  await page.getByRole("button", { name: "もう一度読み込む" }).click();
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
  // 失敗の知らせは画面のコンソールにも出るので、この確かめでは見張りから外す
  problems = [];
});

test("読み込みの失敗が続いても、ログアウトして入口へ出られる", async ({ page, request }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await request.get(`${MOCK}/__mock/down?on=1`);
  await page.goto("/me");
  await expect(page.getByText("うまく読み込めませんでした")).toBeVisible();
  await page.getByRole("button", { name: "ログアウトして入口へ" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "Google で入る" })).toBeVisible();
  const cookies = await page.context().cookies();
  expect(cookies.filter((c) => c.name.startsWith("sb-"))).toEqual([]);
  problems = [];
});

test("名前を作る途中でログインが切れたら、入口で知らせる", async ({ page, request }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/name$/);
  // 見せかけの Supabase の中のログインを全部消して、印を効かなくする
  await request.get(`${MOCK}/__mock/reset`);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await expect(page).toHaveURL(/\/\?e=expired$/);
  await expect(page.getByText("ログインが切れました。もう一度入ってください")).toBeVisible();
  problems = [];
});

test("場面8 アプリの住所とぶつかる ID は、その場で知らせる", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("しおり");
  await page.getByLabel("ID", { exact: true }).fill("Settings");
  await expect(page.getByText("アプリで使う言葉なので選べません")).toBeVisible();
  await expect(page.getByRole("button", { name: "はじめる" })).toBeDisabled();
});

test("回数の上限に当たったら、少し止めている事を知らせ、打った字は残す", async ({ page, request }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await page.waitForTimeout(600);
  await request.get(`${MOCK}/__mock/limit?on=1`);
  await page.getByRole("button", { name: "ID をサイコロで決める" }).click();
  await expect(page.getByText("続けて何度も試したので、少し止めています。しばらくしてからお試しください")).toBeVisible();
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page.getByText("続けて何度も試したので、少し止めています。しばらくしてからお試しください")).toBeVisible();
  await expect(page).toHaveURL(/\/name$/);
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("tsukiyo_shiori");

  await request.get(`${MOCK}/__mock/limit?on=0`);
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
  // 429 の返事はブラウザのコンソールにも出ないが、念のため見張りを空にする
  problems = [];
});

test("打っている途中の確かめが回数の上限に当たっても、知らせは出さず、保存の時に確かめる", async ({ page, request }) => {
  await signIn(page);
  await request.get(`${MOCK}/__mock/limit?on=check`);
  await page.getByLabel("呼び名", { exact: true }).fill("しおり");
  await page.getByLabel("ID", { exact: true }).fill("taken_id");
  await page.waitForTimeout(800);
  await expect(page.getByText("続けて何度も試したので")).toHaveCount(0);
  await expect(page.getByText("この ID は使われています")).toHaveCount(0);
  // 押せる。保存の時に置き場の側が確かめ、使われている事を知らせる
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page.getByText("この ID は使われています")).toBeVisible();
  await expect(page).toHaveURL(/\/name$/);
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await page.waitForTimeout(600);
  await expect(page.getByText("この ID は使われています")).toHaveCount(0);
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
});

test("打っている途中の確かめを止めていた間が明けたら、今の欄の中身でもう一度確かめる", async ({ page, request }) => {
  await page.clock.install();
  await signIn(page);
  await request.get(`${MOCK}/__mock/limit?on=check`);
  await page.getByLabel("呼び名", { exact: true }).fill("しおり");
  await page.getByLabel("ID", { exact: true }).fill("taken_id");
  await page.clock.fastForward(1000);
  await page.waitForTimeout(500);
  await expect(page.getByText("この ID は使われています")).toHaveCount(0);
  await request.get(`${MOCK}/__mock/limit?on=0`);
  await page.clock.fastForward(61_000);
  await page.clock.fastForward(1000);
  await expect(page.getByText("この ID は使われています")).toBeVisible();
});

test("iPhone のアプリの中の画面（Safari の版の印が無い）でも知らせる", async ({ browser }) => {
  const context = await openAs(
    browser,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  );
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByText("アプリの中の画面では、Google で入れない事があります。Safari や Chrome で開いてください")).toBeVisible();
  await context.close();
});

test("前からの ID が、あとで使えない言葉になっていても、呼び名だけ変えられる", async ({ page, request }) => {
  await request.get(`${MOCK}/__mock/seed?nickname=${encodeURIComponent("しおり")}&handle=settings`);
  await signIn(page);
  await expect(page).toHaveURL(/\/me$/);
  await page.getByRole("link", { name: "呼び名と ID を変える" }).click();
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.waitForTimeout(600);
  await expect(page.getByText("アプリで使う言葉なので選べません")).toHaveCount(0);
  await page.getByRole("button", { name: "変える" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
  await expect(page.getByText("@settings", { exact: true })).toBeVisible();
});

test("Google から戻る所の返事は、途中で保存させない", async ({ request }) => {
  const res = await request.get("/auth/callback?code=wrong", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers()["cache-control"]).toContain("no-store");
});

test("LINE などのアプリの中の画面で開いたら、Safari や Chrome で開くよう知らせる", async ({ browser }) => {
  const context = await openAs(
    browser,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.20.0",
  );
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByText("LINE の中の画面では、Google で入れない事があります")).toBeVisible();
  // LINE では、外のブラウザで開く印を付けた住所へのリンクを、Google のボタンより上に出す
  const open = page.getByRole("link", { name: "Safari や Chrome で開く" });
  await expect(open).toHaveAttribute("href", "/?openExternalBrowser=1");
  const google = page.getByRole("button", { name: "Google で入る" });
  expect((await open.boundingBox())!.y).toBeLessThan((await google.boundingBox())!.y);
  await context.close();
});

test("Android のアプリの中の画面でも知らせ、LINE のほかでは外で開くリンクは出さない", async ({ browser }) => {
  const context = await openAs(
    browser,
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
  );
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByText("アプリの中の画面では、Google で入れない事があります。Safari や Chrome で開いてください")).toBeVisible();
  await expect(page.getByRole("link", { name: "Safari や Chrome で開く" })).toHaveCount(0);
  await context.close();
});

test("ふつうのブラウザでは、アプリの中の画面の知らせを出さない", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Google で入る" })).toBeVisible();
  await expect(page.getByText("アプリの中の画面では")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Safari や Chrome で開く" })).toHaveCount(0);
});

test("拡大して狭くなった時（幅 280）も、どの画面も横にはみ出さない", async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 640 });
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  for (const path of ["/", "/?e=invite", "/?e=failed", "/?e=expired", "/nowhere"]) {
    await page.goto(path);
    expect(await wide(), path).toBeLessThanOrEqual(280);
  }
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByLabel("ID", { exact: true }).fill("taken_id");
  await expect(page.getByText("この ID は使われています")).toBeVisible();
  expect(await wide(), "/name").toBeLessThanOrEqual(280);
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
  expect(await wide(), "/me").toBeLessThanOrEqual(280);
  await page.goto("/me/edit");
  expect(await wide(), "/me/edit").toBeLessThanOrEqual(280);
  // 見つからないページの 404 はコンソールにも出るので外す
  problems = problems.filter((p) => !p.includes("status of 404"));
});


test("ID のサイコロの返事を待つ間に打った ID は、消えない", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.waitForTimeout(600);
  // サーバーの返事を遅らせる
  await page.route("**/name", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 800));
    await route.continue();
  });
  const dice = page.getByRole("button", { name: "ID をサイコロで決める" });
  await dice.click();
  await expect(dice).toBeDisabled();
  await page.getByLabel("ID", { exact: true }).fill("jibun_de_utta");
  await expect(dice).toBeEnabled();
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("jibun_de_utta");

  // 打たずに待てば、サイコロの ID が入る
  await dice.click();
  await expect(page.getByLabel("ID", { exact: true })).not.toHaveValue("jibun_de_utta");
});

test("Supabase が入口へ直に戻した時も、入れなかった事を知らせる", async ({ page }) => {
  await page.goto("/?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+parameter+is+invalid");
  await expect(page.getByText("うまく入れませんでした。もう一度お試しください")).toBeVisible();
});

test("ほかのタブで別のアカウントに入り直した後、前の人の画面から保存しても、今の人の名前は変わらない", async ({ page, context, request }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await page.goto("/me/edit");
  // 開いてすぐの確かめが終わるのを待つ（ログアウトの間に聞くと、入口へ戻されるため）
  await page.waitForTimeout(800);

  // 同じブラウザの別のタブで、ログアウトして別の人で入る
  const tab = await context.newPage();
  await tab.goto("/me");
  await tab.getByRole("button", { name: "ログアウト" }).click();
  await expect(tab).toHaveURL(/\/$/);
  await request.get(`${MOCK}/__mock/next-login?as=other`);
  await signIn(tab);
  await expect(tab.getByText("先にいる人", { exact: true })).toBeVisible();

  // 呼び名だけを変えても、前の人の ID を「使われています」と言わず、入り直した事を知らせる
  await page.getByLabel("呼び名", { exact: true }).fill("雨の日の文庫");
  await expect(page.getByText("ほかのアカウントに入り直したので、保存していません")).toBeVisible();
  await expect(page.getByText("この ID は使われています")).toHaveCount(0);

  await page.getByLabel("ID", { exact: true }).fill("amenohi_bunko");
  await page.getByRole("button", { name: "変える" }).click();
  await expect(page.getByText("ほかのアカウントに入り直したので、保存していません")).toBeVisible();
  await tab.reload();
  await expect(tab.getByText("先にいる人", { exact: true })).toBeVisible();
  await expect(tab.getByText("@taken_id", { exact: true })).toBeVisible();

  // 「開き直す」で、今の人の画面へ
  await page.getByRole("link", { name: "開き直す" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText("先にいる人", { exact: true })).toBeVisible();
});

test("名前を作る画面を2枚開いても、先に作った名前を、後の画面が書き換えない", async ({ page, context }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/name$/);
  const tab = await context.newPage();
  await tab.goto("/name");
  await createName(tab, "先の名前", "saki_no");

  await page.getByLabel("呼び名", { exact: true }).fill("あとの名前");
  await page.getByLabel("ID", { exact: true }).fill("ato_no");
  await page.getByRole("button", { name: "はじめる" }).click();
  // 黙って捨てず、もうある事を知らせて、変える画面へ行けるようにする
  await expect(page.getByText("名前は、もう作ってあります")).toBeVisible();
  await page.getByRole("link", { name: "変える" }).click();
  await expect(page).toHaveURL(/\/me\/edit$/);
  await expect(page.getByLabel("呼び名", { exact: true })).toHaveValue("先の名前");
  await expect(page.getByLabel("ID", { exact: true })).toHaveValue("saki_no");
});

test("保存の返事を待つ間は、欄もサイコロも動かせない（打った字が黙って消えないように）", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await page.waitForTimeout(600);
  await page.route("**/name", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page.getByLabel("呼び名", { exact: true })).not.toBeEditable();
  await expect(page.getByLabel("ID", { exact: true })).not.toBeEditable();
  await expect(page.getByRole("button", { name: "呼び名をサイコロで決める" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "ID をサイコロで決める" })).toBeDisabled();
  await expect(page).toHaveURL(/\/me$/);
});

test("サイコロで決まった呼び名と ID を、読み上げに知らせる", async ({ page }) => {
  await signIn(page);
  const status = page.getByRole("status");
  await page.getByRole("button", { name: "呼び名をサイコロで決める" }).click();
  await expect(status).toHaveText(`呼び名：${await page.getByLabel("呼び名", { exact: true }).inputValue()}`);
  const handle = page.getByLabel("ID", { exact: true });
  await page.getByRole("button", { name: "ID をサイコロで決める" }).click();
  await expect(handle).not.toHaveValue("");
  await expect(status).toHaveText(`ID：${await handle.inputValue()}`);
});

// ── 印の更新と、Supabase の障害 ─────────────────────────

const AUTH_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

async function authCookies(context: BrowserContext) {
  return (await context.cookies()).filter((c) => AUTH_COOKIE.test(c.name)).sort((a, b) => a.name.localeCompare(b.name));
}

/** 1時間たって、ログインの印が切れたのと同じ形にする（印の中の「いつまで」を過ぎた時刻に書き換える） */
async function expireSession(context: BrowserContext) {
  const cookies = await authCookies(context);
  const joined = cookies.map((c) => c.value).join("");
  const session = JSON.parse(Buffer.from(joined.replace(/^base64-/, ""), "base64url").toString("utf8"));
  session.expires_at = Math.floor(Date.now() / 1000) - 60;
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  expect(value.length).toBeLessThan(3180);
  const [first] = cookies;
  await context.clearCookies({ name: AUTH_COOKIE });
  await context.addCookies([{ ...first, name: first.name.replace(/\.\d+$/, ""), value }]);
}

test("印が切れて戻ってきたら、新しい印に替えて、入ったまま続けられる", async ({ page, context, request }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await expireSession(context);
  const [old] = await authCookies(context);

  await page.goto("/me");
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
  const renewed = await authCookies(context);
  expect(renewed.map((c) => c.value).join("")).not.toBe(old.value);
  for (const c of renewed) {
    expect(c, c.name).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    // 閉じても残る（30日より長い）
    expect(c.expires, c.name).toBeGreaterThan(Date.now() / 1000 + 30 * 24 * 3600);
  }
  expect((await (await request.get(`${MOCK}/__mock/state`)).json()).refreshes).toBe(1);
  await page.reload();
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
});

for (const as of ["limit", "down"] as const) {
  test(`印の更新だけが断られた時（${as}）は、くり返さず、印を残して読み込み直しを出す`, async ({ page, context, request }) => {
    await signIn(page);
    await createName(page, "月夜のしおり", "tsukiyo_shiori");
    await expireSession(context);
    const before = await authCookies(context);
    await request.get(`${MOCK}/__mock/token?as=${as}`);

    await page.goto("/me");
    await expect(page.getByText("うまく読み込めませんでした")).toBeVisible();
    expect(await authCookies(context)).toEqual(before);
    // 更新を頼むのは、画面を1つ開くごとに1回だけ
    expect((await (await request.get(`${MOCK}/__mock/state`)).json()).refreshes).toBe(1);

    await request.get(`${MOCK}/__mock/token?as=ok`);
    await page.getByRole("button", { name: "もう一度読み込む" }).click();
    await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
    problems = [];
  });
}

test("印が切れた人でも、Supabase に届かない時にログアウトできる", async ({ page, context, request }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await expireSession(context);
  await request.get(`${MOCK}/__mock/down?on=1`);
  await page.goto("/me");
  await page.getByRole("button", { name: "ログアウトして入口へ" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "Google で入る" })).toBeVisible();
  expect(await authCookies(context)).toEqual([]);
  problems = [];
});

for (const expired of [true, false]) {
  test(`Supabase が返事をしない時も、10秒たたずに読み込み直しを出す（印が${expired ? "切れた" : "生きている"}人）`, async ({
    page,
    context,
    request,
  }) => {
    await signIn(page);
    await createName(page, "月夜のしおり", "tsukiyo_shiori");
    if (expired) await expireSession(context);
    await request.get(`${MOCK}/__mock/hang?on=1`);
    const start = Date.now();
    await page.goto("/me");
    await expect(page.getByText("うまく読み込めませんでした")).toBeVisible();
    expect(Date.now() - start).toBeLessThan(10_000);
    expect(await authCookies(context)).not.toEqual([]);
    problems = [];
  });
}

test("印は新しくできたのに、その後が届かなかった時も、新しい印を渡す", async ({ page, context, request }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await expireSession(context);
  const [old] = await authCookies(context);
  await request.get(`${MOCK}/__mock/hang?on=user`);
  await page.goto("/me");
  await expect(page.getByText("うまく読み込めませんでした")).toBeVisible();
  expect((await authCookies(context)).map((c) => c.value).join("")).not.toBe(old.value);

  await request.get(`${MOCK}/__mock/hang?on=0`);
  await page.getByRole("button", { name: "もう一度読み込む" }).click();
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
  problems = [];
});

test("外から「届かない」の印を付けて来ても、画面はふつうに開く", async ({ page }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await page.setExtraHTTPHeaders({ "x-supabase-unreachable": "1" });
  await page.goto("/me");
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
});

// ── 変えた名前が、黙って戻る・捨てられる事がない ──────────────

test("前から開いていた編集の画面で呼び名だけ変えても、ほかのタブで変えた ID は戻らない", async ({ page, context }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await page.goto("/me/edit");

  const tab = await context.newPage();
  await tab.goto("/me/edit");
  await tab.getByLabel("ID", { exact: true }).fill("atarashii_id");
  await tab.getByRole("button", { name: "変える" }).click();
  await expect(tab.getByText("@atarashii_id", { exact: true })).toBeVisible();

  await page.getByLabel("呼び名", { exact: true }).fill("雨の日の文庫");
  await page.getByRole("button", { name: "変える" }).click();
  await expect(page.getByText("雨の日の文庫", { exact: true })).toBeVisible();
  await expect(page.getByText("@atarashii_id", { exact: true })).toBeVisible();
});

test("変えた後に「戻る」を押すと、編集の画面には、変えた後の名前が入っている", async ({ page }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await page.getByRole("link", { name: "呼び名と ID を変える" }).click();
  await page.getByLabel("呼び名", { exact: true }).fill("雨の日の文庫");
  await page.getByRole("button", { name: "変える" }).click();
  await expect(page.getByText("雨の日の文庫", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/me\/edit$/);
  await expect(page.getByLabel("呼び名", { exact: true })).toHaveValue("雨の日の文庫");
});

test("保存の返事だけが届かなかった時、同じ名前でやり直せば進み、直した名前なら、もうある事を知らせる", async ({ page, request }) => {
  await signIn(page);
  await request.get(`${MOCK}/__mock/lose-save-answer`);
  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByLabel("ID", { exact: true }).fill("tsukiyo_shiori");
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page.getByText("うまくいきませんでした")).toBeVisible();

  await page.getByLabel("呼び名", { exact: true }).fill("雨の日の文庫");
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page.getByText("名前は、もう作ってあります")).toBeVisible();

  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
});

test("変えた返事だけが届かなかった後、元の名前に打ち直して保存すれば、元の名前になる", async ({ page, request }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await page.goto("/me/edit");
  await request.get(`${MOCK}/__mock/lose-save-answer`);
  await page.getByLabel("呼び名", { exact: true }).fill("雨の日の文庫");
  await page.getByRole("button", { name: "変える" }).click();
  await expect(page.getByText("うまくいきませんでした")).toBeVisible();

  await page.getByLabel("呼び名", { exact: true }).fill("月夜のしおり");
  await page.getByRole("button", { name: "変える" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText("月夜のしおり", { exact: true })).toBeVisible();
});

// ── 入口へ直に戻された時・キー・読み上げ ──────────────────

test("戻り先が合わずに入口へ戻された時も、黙ったままにしない", async ({ page }) => {
  await page.goto("/?code=00000000-0000-0000-0000-000000000000");
  await expect(page.getByText("うまく入れませんでした。もう一度お試しください")).toBeVisible();
  await page.goto("/?error=access_denied&error_code=signup_disabled");
  await expect(page).toHaveURL(/\/\?e=invite$/);
  await expect(page.getByText("いまは招待した人だけが入れます")).toBeVisible();
});

test("呼び名の欄の「次へ」は、保存せずに ID の欄へ移す。変換を決める Enter では動かない", async ({ page }) => {
  await signIn(page);
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await page.goto("/me/edit");
  const nickname = page.getByLabel("呼び名", { exact: true });
  await nickname.fill("雨の日の文庫");
  await nickname.evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })),
  );
  await expect(nickname).toBeFocused();
  await nickname.press("Enter");
  await expect(page.getByLabel("ID", { exact: true })).toBeFocused();
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(/\/me\/edit$/);
  // ID の欄の「完了」は、これまで通り保存する
  await page.getByLabel("ID", { exact: true }).press("Enter");
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText("雨の日の文庫", { exact: true })).toBeVisible();
});

test("画面ごとに題名が付き、失敗の画面は読み上げに知らせる", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("BookTown");
  await signIn(page);
  await expect(page).toHaveTitle("名前を作る｜BookTown");
  await createName(page, "月夜のしおり", "tsukiyo_shiori");
  await expect(page).toHaveTitle("わたし｜BookTown");
  await page.getByRole("link", { name: "呼び名と ID を変える" }).click();
  await expect(page).toHaveTitle("呼び名と ID を変える｜BookTown");
  await request.get(`${MOCK}/__mock/down?on=1`);
  await page.goto("/me");
  await expect(page.getByRole("alert").filter({ hasText: "うまく読み込めませんでした" })).toBeVisible();
  problems = [];
});

test("押した後の待つ間も今いる所は消えず、欄の問題が返ったらその欄へ移る", async ({ page, request }) => {
  await signIn(page);
  await request.get(`${MOCK}/__mock/limit?on=check`);
  await page.getByLabel("呼び名", { exact: true }).fill("しおり");
  await page.getByLabel("ID", { exact: true }).fill("taken_id");
  await page.waitForTimeout(600);
  await page.route("**/name", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const submit = page.getByRole("button", { name: "はじめる" });
  await submit.press("Enter");
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await expect(submit).toBeFocused();
  await expect(page.locator(".slow")).toBeVisible();
  await expect(page.getByText("この ID は使われています")).toBeVisible();
  await expect(page.getByLabel("ID", { exact: true })).toBeFocused();
});
