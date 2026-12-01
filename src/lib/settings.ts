import type { Settings } from '@prisma/client'
import { cache } from 'react'
import { prisma } from '@/lib/db'

export type { Settings }

// The studio has one settings row, id 1. A fresh database (or one the seed
// hasn't touched) gets it with the schema defaults on first read, so no route
// has to handle "no settings". Upsert, not find-then-create, so two first
// requests can't race to insert the same id.
//
// The row holds owner-only fields (secretPhrase, address): never return it to
// a client; map what a client may see through dto.ts.
export function getSettings(): Promise<Settings> {
  return prisma.settings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} })
}

/**
 * getSettings, read at most once per server request: the root layout's
 * metadata and the page it wraps share one query. Use this from server
 * components; route handlers and jobs keep getSettings (outside a request
 * React's cache() doesn't memoise).
 */
export const getSettingsCached = cache(getSettings)
