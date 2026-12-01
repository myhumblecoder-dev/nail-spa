import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Where Twilio, Anthropic and APNs (node:http2, src/lib/push.ts) may be used.
const SEAM_FILES = ["src/lib/providers/**", "src/lib/push.ts"];

const SDK_MESSAGE = "Twilio, Anthropic and APNs go through src/lib/providers (ADR 0056).";
const PUSH_MESSAGE = "src/lib/push.ts is the real APNs sender; use getProviders().push (ADR 0056).";

// esquery regexes end at the first "/", escaped or not, so [^\w] stands in
// for a slash.
const SDK_SOURCE = String.raw`/^(twilio|@anthropic-ai[^\w]sdk|node:http2|http2)([^\w].*)?$/`;
const PUSH_SOURCE = String.raw`/^(@[^\w]lib[^\w]push|([.][.]?[^\w])+(lib[^\w])?push)$/`;

function boundaryRules({ includePush }) {
  const dynamic = (source, message) => [
    { selector: `CallExpression[callee.name='require'][arguments.0.value=${source}]`, message },
    { selector: `ImportExpression[source.value=${source}]`, message },
  ];
  return {
    "no-restricted-imports": [
      "error",
      {
        paths: ["node:http2", "http2"].map((name) => ({ name, message: SDK_MESSAGE })),
        patterns: [
          { group: ["twilio", "twilio/*", "@anthropic-ai/sdk", "@anthropic-ai/sdk/*"], message: SDK_MESSAGE },
          ...(includePush ? [{ regex: String.raw`^(@/lib/push|(\.\.?/)+(lib/)?push)$`, message: PUSH_MESSAGE }] : []),
        ],
      },
    ],
    // no-restricted-imports only sees static imports; this catches require()
    // and import().
    "no-restricted-syntax": [
      "error",
      ...dynamic(SDK_SOURCE, SDK_MESSAGE),
      ...(includePush ? dynamic(PUSH_SOURCE, PUSH_MESSAGE) : []),
    ],
  };
}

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
  // Two blocks because a later block's options replace an earlier one's for
  // the same rule: push.test.ts may import ./push, but not the SDKs.
  {
    ignores: [...SEAM_FILES, "src/lib/push.test.ts"],
    rules: boundaryRules({ includePush: true }),
  },
  {
    files: ["src/lib/push.test.ts"],
    rules: boundaryRules({ includePush: false }),
  },
]);

export default eslintConfig;
