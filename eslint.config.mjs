import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Where APNs (node:http2, src/lib/push.ts) and Resend may be used. There is
// no texting service (ADR 0110) and no model SDK at all (ADR 0111;
// src/lib/noModel.test.ts keeps it that way).
const SEAM_FILES = ["src/lib/providers/**", "src/lib/push.ts"];

const SDK_MESSAGE = "APNs goes through src/lib/providers (ADR 0056).";
const PUSH_MESSAGE = "src/lib/push.ts is the real APNs sender; use getProviders().push (ADR 0056).";
const EMAIL_MESSAGE = "Email goes through getProviders().email (src/lib/providers, ADR 0114).";

// esquery regexes end at the first "/", escaped or not, so [^\w] stands in
// for a slash.
const SDK_SOURCE = String.raw`/^(node:http2|http2)([^\w].*)?$/`;
const PUSH_SOURCE = String.raw`/^(@[^\w]lib[^\w]push|([.][.]?[^\w])+(lib[^\w])?push)$/`;
// Resend is reached with fetch, so there is no SDK import to ban: what stays
// in the seam is the real sender module, a Resend SDK should one be added,
// and Resend's host in any string.
const EMAIL_SOURCE = String.raw`/(^resend([^\w].*)?$|providers[^\w]resend([.][cm]?[jt]s)?$)/`;
const EMAIL_HOST = String.raw`/api[.]resend[.]com/`;
const EMAIL_IMPORT_REGEX = String.raw`(^resend(/.*)?$|providers/resend(\.[cm]?[jt]s)?$)`;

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
          ...(includePush
            ? [{ regex: String.raw`^(@/lib/push|(\.\.?/)+(lib/)?push)$`, message: PUSH_MESSAGE }]
            : []),
          { regex: EMAIL_IMPORT_REGEX, message: EMAIL_MESSAGE },
        ],
      },
    ],
    // no-restricted-imports only sees static imports; this catches require()
    // and import().
    "no-restricted-syntax": [
      "error",
      ...dynamic(SDK_SOURCE, SDK_MESSAGE),
      ...(includePush ? dynamic(PUSH_SOURCE, PUSH_MESSAGE) : []),
      ...dynamic(EMAIL_SOURCE, EMAIL_MESSAGE),
      { selector: `Literal[value=${EMAIL_HOST}]`, message: EMAIL_MESSAGE },
      { selector: `TemplateElement[value.raw=${EMAIL_HOST}]`, message: EMAIL_MESSAGE },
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
