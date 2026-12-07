import type { Metadata, Viewport } from 'next'
import { connection } from 'next/server'
import { getSettingsCached } from '@/lib/settings'
import { DEFAULT_STUDIO_NAME, studioMetadata } from '@/lib/siteMetadata'
import './globals.css'

export async function generateMetadata(): Promise<Metadata> {
  // Read Settings per request, not at build time: the studio name can change,
  // and the build has no database. Pages that call getSettingsCached in the
  // same request reuse this read. If cacheComponents is ever turned on, this
  // runtime read needs revisiting (see architecture › Website UI).
  await connection()
  try {
    const { studioName } = await getSettingsCached()
    return studioMetadata(studioName)
  } catch (error) {
    // A title is not worth a 500: a preview database without the schema, or
    // the database briefly down, still gets a page with the default name.
    console.error('root layout: could not read Settings for metadata', error)
    return studioMetadata(DEFAULT_STUDIO_NAME)
  }
}

export const viewport: Viewport = {
  colorScheme: 'light dark',
  // The browser chrome matches the page background (ux §2.1 bg).
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FBF7F5' },
    { media: '(prefers-color-scheme: dark)', color: '#1A1517' },
  ],
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-bg text-body text-ink antialiased">
        {/* Each page sets its own width: Screen is the 480px app column (ux
            §2.3), the landing frame is wider on desktop (ADR 0091). */}
        {children}
      </body>
    </html>
  )
}
