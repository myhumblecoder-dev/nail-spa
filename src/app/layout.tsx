import type { Metadata, Viewport } from 'next'
import { connection } from 'next/server'
import { cache } from 'react'
import { getSettings } from '@/lib/settings'
import { studioMetadata } from '@/lib/siteMetadata'
import './globals.css'

// One settings read per request, shared by metadata and any page that wants it.
const settings = cache(getSettings)

export async function generateMetadata(): Promise<Metadata> {
  // Read Settings per request, not at build time: the studio name can change,
  // and the build has no database.
  await connection()
  const { studioName } = await settings()
  return studioMetadata(studioName)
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
        {/* Mobile-first single column: 480px max, centred, 16px gutter (ux §2.3). */}
        <div className="mx-auto w-full max-w-content px-gutter">{children}</div>
      </body>
    </html>
  )
}
