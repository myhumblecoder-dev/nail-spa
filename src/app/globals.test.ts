// @vitest-environment node
// Reads the stylesheet from disk; jsdom would turn import.meta.url into http:.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// ux-design.md §2.1, the same values as ios/NailSpa/Assets.xcassets (checked by
// ThemeTests). A change here must change both.
const TOKENS: Record<string, { light: string; dark: string }> = {
  bg: { light: '#FBF7F5', dark: '#1A1517' },
  card: { light: '#FFFFFF', dark: '#241E21' },
  border: { light: '#EDE4E7', dark: '#3A3035' },
  ink: { light: '#2B2226', dark: '#F3ECEF' },
  secondary: { light: '#6E6268', dark: '#B3A7AD' },
  faint: { light: '#8F8389', dark: '#8E8288' },
  accent: { light: '#A23E62', dark: '#E79AB4' },
  onAccent: { light: '#FFFFFF', dark: '#1A1517' },
  accentWash: { light: '#F7E9EE', dark: '#3A2630' },
  accentInk: { light: '#8A3354', dark: '#F2C3D3' },
  success: { light: '#2F7A5B', dark: '#7FCBA8' },
  warning: { light: '#A15C1A', dark: '#E8A65C' },
  danger: { light: '#B3261E', dark: '#F08A80' },
}

const css = readFileSync(fileURLToPath(new URL('./globals.css', import.meta.url)), 'utf8')

// The body of the first `{ … }` block after `marker` (one level of nesting).
function block(marker: string): string {
  const start = css.indexOf(marker)
  if (start < 0) throw new Error(`no ${marker} in globals.css`)
  let depth = 0
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', start) + 1, i)
  }
  throw new Error(`unclosed ${marker}`)
}

function vars(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of body.matchAll(/(--[\w*-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim()
  return out
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

const light = vars(block('@theme'))
const dark = vars(block('@media (prefers-color-scheme: dark)'))

describe('globals.css colour tokens', () => {
  it.each(Object.entries(TOKENS))('%s has its light value in @theme', (name, { light: hex }) => {
    expect(light[`--color-${kebab(name)}`]?.toUpperCase()).toBe(hex)
  })

  it.each(Object.entries(TOKENS))('%s has its dark value under prefers-color-scheme: dark', (name, { dark: hex }) => {
    expect(dark[`--color-${kebab(name)}`]?.toUpperCase()).toBe(hex)
  })

  it('defines no colour beyond the ux tokens, so the default palette cannot creep in', () => {
    const names = Object.keys(light).filter((k) => k.startsWith('--color-') && k !== '--color-*')
    expect(names.sort()).toEqual(Object.keys(TOKENS).map((n) => `--color-${kebab(n)}`).sort())
    expect(light['--color-*']).toBe('initial')
  })

  it('paints the body with the bg and ink tokens', () => {
    const body = block('body {')
    expect(body).toMatch(/--color-bg/)
    expect(body).toMatch(/--color-ink/)
  })
})

describe('globals.css type, radius and layout tokens', () => {
  it.each([
    ['title', '1.75rem', '700'],
    ['heading', '1.25rem', '600'],
    ['body', '1.0625rem', '400'],
    ['emphasis', '1.0625rem', '600'],
    ['caption', '0.875rem', '400'],
  ])('text-%s is %s / %s in rem, so it scales with the reader’s font size', (name, size, weight) => {
    expect(light[`--text-${name}`]).toBe(size)
    expect(light[`--text-${name}--font-weight`]).toBe(weight)
  })

  it('has card (16) and control (12) radii, the 44px tap target and the 480px column', () => {
    expect(light['--radius-card']).toBe('1rem')
    expect(light['--radius-control']).toBe('0.75rem')
    expect(light['--spacing-tap']).toBe('2.75rem')
    expect(light['--spacing-button']).toBe('3.125rem')
    expect(light['--container-content']).toBe('30rem')
  })

  it('uses the system-ui stack', () => {
    expect(light['--font-sans']).toMatch(/^system-ui/)
  })
})

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('token contrast (WCAG AA, ux §7)', () => {
  // Every text pair the components use. Body text needs 4.5:1.
  const text: [fg: string, bg: string][] = [
    ...['ink', 'secondary', 'accent', 'success', 'warning', 'danger'].flatMap(
      (fg) => [[fg, 'bg'], [fg, 'card']] as [string, string][]
    ),
    ['onAccent', 'accent'],
    ['onAccent', 'danger'],
    ['accentInk', 'accentWash'],
  ]
  for (const theme of ['light', 'dark'] as const) {
    it.each(text)(`${theme}: %s on %s is at least 4.5:1`, (fg, bg) => {
      expect(contrast(TOKENS[fg][theme], TOKENS[bg][theme])).toBeGreaterThanOrEqual(4.5)
    })

    // Non-text (WCAG 1.4.11): the focus ring and input borders need 3:1.
    it.each([
      ['accent', 'bg'],
      ['accent', 'card'],
      ['secondary', 'card'],
    ])(`${theme}: %s (ring/border) on %s is at least 3:1`, (fg, bg) => {
      expect(contrast(TOKENS[fg][theme], TOKENS[bg][theme])).toBeGreaterThanOrEqual(3)
    })
  }
})
