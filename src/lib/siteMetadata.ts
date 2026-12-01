import type { Metadata } from 'next'

/** Site-wide metadata from the studio name in Settings. */
export function studioMetadata(studioName: string): Metadata {
  return {
    title: { default: studioName, template: `%s · ${studioName}` },
    // Invite-only: nothing here is meant to be found by searching.
    robots: { index: false, follow: false },
  }
}
