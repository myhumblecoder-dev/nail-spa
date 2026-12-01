// The one switch for every /api/dev/* route, /dev/* page and dev-only behaviour
// (the dev clock). Every Vercel build, previews included, runs with
// NODE_ENV=production, so dev tools are dead there even if DEV_AUTH leaks into
// its environment (ADR 0058). Never weaken this.
export function devToolsEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.DEV_AUTH === '1'
}

/**
 * Wraps a dev route handler so it answers 404 unless dev tools are on.
 *
 * 404 rather than 403: outside local dev the route should look absent. The
 * guard runs per request, so it reads the environment the server is actually
 * running with, not whatever it was when the module loaded.
 */
export function devOnly<Args extends unknown[]>(
  handler: (request: Request, ...rest: Args) => Response | Promise<Response>
) {
  return async (request: Request, ...rest: Args): Promise<Response> => {
    if (!devToolsEnabled()) return new Response(null, { status: 404 })
    return handler(request, ...rest)
  }
}
