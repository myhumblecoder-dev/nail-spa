import type { Metadata } from 'next'

/** The schema default for Settings.studioName, used when Settings can't be read. */
export const DEFAULT_STUDIO_NAME = 'Nail Spa'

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
