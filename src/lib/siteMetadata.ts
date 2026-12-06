import type { Metadata } from 'next'

/**
 * The app's public name (owner decision, 2026-12-05), used when Settings can't
 * be read. The schema default for Settings.studioName is still the working
 * name "Nail Spa" (schema changes are owner-approved only), so a fresh
 * production row is renamed in Settings at launch (architecture §8.5).
 */
export const DEFAULT_STUDIO_NAME = 'Yo Candy Nails'

/** The schema default for Settings.ownerName, used when Settings can't be read. */
export const DEFAULT_OWNER_NAME = 'Yoyo'

/** Site-wide metadata from the studio name in Settings. */
export function studioMetadata(studioName: string): Metadata {
  return {
    title: { default: studioName, template: `%s · ${studioName}` },
    // Invite-only: nothing here is meant to be found by searching.
    robots: { index: false, follow: false },
  }
}
