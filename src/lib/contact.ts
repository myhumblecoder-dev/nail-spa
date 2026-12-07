/**
 * Who stands behind the app, named on the privacy, terms and support pages.
 *
 * A privacy policy with no named operator has no identified controller, and
 * terms with no named party are an agreement with nobody. The developer's
 * individual Apple Developer membership is the App Store seller, so the name
 * here has to match the seller name on the listing (owner decision,
 * 2026-12-05). One constant so the pages can't drift from each other.
 */
export const DEVELOPER = 'Thomas Gooch'

/**
 * The support address for the support page and App Store Connect's support
 * contact; the two must be the same (owner decision, 2026-12-05; architecture
 * §8.5's launch runbook). Typed nullable so the support page keeps its marked
 * placeholder should it ever be unset again.
 */
export const SUPPORT_EMAIL: string | null = 'myhumblecoder@gmail.com'
