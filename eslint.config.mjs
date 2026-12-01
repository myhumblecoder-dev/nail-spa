import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Agent worktrees: whole copies of the repo, build output included.
    ".claude/worktrees/**",
  ]),
  {
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: { "@typescript-eslint/no-explicit-any": "warn" },
  },
  {
    rules: { "react/no-unescaped-entities": "off" },
  },
  // External services only through the provider seams (ADR 0056), so every
  // flow keeps running against fakes. eslint.config.test.ts proves it bites.
  {
    ignores: ["src/lib/providers/**", "src/lib/push.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["node:http2", "http2"].map((name) => ({
            name,
            message: "APNs goes through src/lib/providers (ADR 0056).",
          })),
          patterns: [
            {
              group: ["twilio", "twilio/*", "@anthropic-ai/sdk", "@anthropic-ai/sdk/*"],
              message: "Twilio and Anthropic go through src/lib/providers (ADR 0056).",
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;
