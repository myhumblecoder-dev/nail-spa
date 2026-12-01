import { Prisma, type Settings } from '@prisma/client'
import { cache } from 'react'
import { prisma } from '@/lib/db'

export type { Settings }

// The studio has one settings row, id 1. A fresh database (or one the seed
// hasn't touched) gets it with the schema defaults on first read, so no route
// has to handle "no settings". Prisma's upsert is not atomic here: 20
// concurrent first reads of an empty table gave two P2002s on id 1. The
// loser's P2002 means the row now exists, so it reads that one.
//
// The row holds owner-only fields (secretPhrase, address): never return it to
// a client; map what a client may see through dto.ts.
export async function getSettings(): Promise<Settings> {
  try {
    return await prisma.settings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    return prisma.settings.findUniqueOrThrow({ where: { id: 1 } })
  }
}

/**
 * getSettings, read at most once per server request: the root layout's
 * metadata and the page it wraps share one query. Use this from server
 * components; route handlers and jobs keep getSettings (outside a request
 * React's cache() doesn't memoise).
 */
export const getSettingsCached = cache(getSettings)
