import { defineConfig, devices } from "@playwright/test";

// 画面を通しで触る確かめ。本物の Supabase の代わりに見せかけ（tests/e2e/mock-supabase.ts）を立て、
// 組み立て済みのアプリ（pnpm build の後）を動かして触る。

const APP_PORT = 3100;
const MOCK_PORT = 54399;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    ...devices["Desktop Chrome"],
    locale: "ja-JP",
  },
  webServer: [
    {
      command: `node tests/e2e/mock-supabase.ts`,
      url: `http://127.0.0.1:${MOCK_PORT}/__mock/state`,
      env: { MOCK_PORT: String(MOCK_PORT) },
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec next start -p ${APP_PORT}`,
      url: `http://localhost:${APP_PORT}/`,
      env: {
        SUPABASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
        SUPABASE_PUBLISHABLE_KEY: "sb_publishable_mock",
      },
      reuseExistingServer: false,
    },
  ],
});
