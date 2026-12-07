import { describe, it, expect } from 'vitest'
import { assertLocalDatabase } from './localDbGuard'

describe('assertLocalDatabase', () => {
  it.each([
    'postgresql://postgres:postgres@localhost:5433/nail_spa?schema=public',
    'postgresql://postgres@127.0.0.1:5433/nail_spa',
    'postgresql://localhost/nail_spa',
    'postgres://user:pw@LOCALHOST:5433/db',
    'postgresql://postgres@localhost:5433/nail_spa?schema=public&sslmode=disable',
  ])('allows %s', (url) => {
    expect(() => assertLocalDatabase(url, 'db:reset')).not.toThrow()
  })

  it.each([
    'postgresql://user:pw@ep-cool-123.neon.tech/neondb?sslmode=require',
    'postgresql://x@db.example.com/x',
    // The host is what counts, not where the word appears.
    'postgresql://localhost:pw@evil.example.com/db',
    'postgresql://user@localhost.evil.example.com/db',
    'postgresql://user@db.example.com/localhost',
    'postgresql://user@10.0.0.5:5432/db',
  ])('refuses %s', (url) => {
    expect(() => assertLocalDatabase(url, 'db:reset')).toThrow(
      'Refusing: db:reset only runs against localhost',
    )
  })

  // libpq and Prisma let a `host` (or `hostaddr`) query parameter override the
  // authority, so a localhost authority proves nothing once one is present.
  it.each([
    'postgresql://u:p@localhost:5433/db?host=ep-x.neon.tech',
    'postgresql://u:p@localhost:5433/db?schema=public&host=ep-x.neon.tech',
    'postgresql://u:p@127.0.0.1:5433/db?hostaddr=10.0.0.5',
    'postgresql://u:p@localhost:5433/db?HOST=ep-x.neon.tech',
    'postgresql://u:p@localhost:5433/db?host=localhost',
  ])('refuses a host query parameter (%s)', (url) => {
    expect(() => assertLocalDatabase(url, 'db:reset')).toThrow(
      'Refusing: db:reset only runs against localhost',
    )
  })

  it.each([undefined, '', 'not a url'])('refuses a missing or unreadable URL (%j)', (url) => {
    expect(() => assertLocalDatabase(url, 'db:seed')).toThrow(
      'Refusing: db:seed only runs against localhost',
    )
  })

  it('names the host it refused but never echoes the password', () => {
    expect(() =>
      assertLocalDatabase('postgresql://user:s3cret@ep-cool-123.neon.tech/db', 'db:reset'),
    ).toThrow(/ep-cool-123\.neon\.tech/)
    expect(() =>
      assertLocalDatabase('postgresql://user:s3cret@ep-cool-123.neon.tech/db', 'db:reset'),
    ).not.toThrow(/s3cret/)
  })
})
