/**
 * The privacy page's "What we don't do" section, word for word. It is the one
 * place the site names phone numbers, texts or AI, and only to deny them
 * (ADR 0110: no phone numbers, no SMS; ADR 0111: no AI). Kept here so the
 * page test can take these sentences out and check that nothing else on the
 * page mentions any of them.
 */
export const NEVER_COLLECTED = [
  "We don't ask for your phone number and we never send text messages. Notifications come to your iPhone through the app.",
  "No AI is used anywhere in the app, and nothing you write is sent to an AI service.",
  "We don't track you across other apps or websites, show ads, or sell or share your information for advertising.",
] as const
