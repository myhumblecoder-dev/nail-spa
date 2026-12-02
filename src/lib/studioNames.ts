import { getSettingsCached } from '@/lib/settings'
import { DEFAULT_OWNER_NAME, DEFAULT_STUDIO_NAME } from '@/lib/siteMetadata'
import type { StudioNames } from '@/lib/copy'

/**
 * The studio and owner names for a public page. The landing page is the
 * first thing anyone sees, so a database hiccup falls back to the schema
 * defaults rather than an error page (as the root layout's title does).
 */
export async function studioNames(): Promise<StudioNames> {
  try {
    const { studioName, ownerName } = await getSettingsCached()
    return { studioName, ownerName }
  } catch (error) {
    console.error('studioNames: could not read Settings', error)
    return { studioName: DEFAULT_STUDIO_NAME, ownerName: DEFAULT_OWNER_NAME }
  }
}
