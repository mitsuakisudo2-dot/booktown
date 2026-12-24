import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // 人が入れた字を HTML として動かさない（React に字として出させる）
      "react/no-danger": "error",
      "no-restricted-properties": [
        "error",
        { property: "innerHTML", message: "字は textContent か React で出す" },
        { property: "outerHTML", message: "字は textContent か React で出す" },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "next-env.d.ts", "node_modules/**", "test-results/**", "playwright-report/**"]),
]);
