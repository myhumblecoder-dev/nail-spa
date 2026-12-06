import type { Metadata } from 'next'

/**
 * The app's public name (owner decision, 2026-12-05): what a fresh Settings
 * row is created with (settings.ts, SETTINGS_CREATE) and what the site shows
 * when Settings can't be read. The schema's @default("Nail Spa") for
 * Settings.studioName is the old working name, left only to avoid a schema
 * edit; getSettings never relies on it.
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
