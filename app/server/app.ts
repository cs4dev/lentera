import { fetchRequestHandler } from '@trpc/server/adapters/fetch'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie } from 'hono/cookie'
import { csrf } from 'hono/csrf'
import { secureHeaders } from 'hono/secure-headers'
import type { Db } from './db.ts'
import { log } from './env.ts'
import { mockPms } from './pms.ts'
import { type Role, router } from './router.ts'

const roles: Role[] = ['guest', 'associate', 'manager', 'owner']
const isId = /^[0-9a-f-]{36}$/

export function createApp(opts: { db: Db; url: string; pms: () => string; publicDir: string }) {
  const app = new Hono()
  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
        formAction: ["'none'"],
      },
    }),
  )
  app.route('/mock-pms', mockPms)
  app.get('/ready', async (c) => {
    try {
      const [row] = await opts.db<{ runs: number }[]>`select count(*)::int as runs from runs`
      return row?.runs ? c.json({ ready: true }) : c.json({ ready: false }, 503)
    } catch (error) {
      log.error('readiness', error)
      return c.json({ ready: false }, 503)
    }
  })
  app.use('/trpc/*', csrf(), bodyLimit({ maxSize: 100_000 }), (c) => {
    // The cookie only tells visitors apart, so nobody reads someone else's request. It is not a login.
    let visitor = getCookie(c, 'visitor') ?? ''
    if (!isId.test(visitor)) {
      visitor = crypto.randomUUID()
      setCookie(c, 'visitor', visitor, {
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
        secure: c.req.header('x-forwarded-proto') === 'https',
      })
    }
    const role = roles.find((r) => r === c.req.header('x-role')) ?? null
    return fetchRequestHandler({
      endpoint: '/trpc',
      req: c.req.raw,
      router,
      createContext: () => ({ db: opts.db, url: opts.url, pms: opts.pms(), visitor, role }),
    }).then((res) => {
      // newResponse keeps the visitor cookie; returning the raw response would drop it.
      const out = c.newResponse(res.body, res)
      out.headers.set('cache-control', 'no-store')
      return out
    })
  })
  app.get('*', async (c) => {
    const { pathname } = new URL(c.req.url)
    if (/^\/(img\/)?[\w-]+\.(js|css|jpg)$/.test(pathname)) {
      const file = Bun.file(`${opts.publicDir}${pathname}`)
      if (!(await file.exists())) return c.notFound()
      c.header('cache-control', pathname.startsWith('/img/') ? 'public, max-age=86400' : 'no-cache')
      c.header('content-type', file.type)
      return c.body(file.stream())
    }
    // Every other path is a client route; the client shows its own not-found page.
    c.header('cache-control', 'no-cache')
    return c.html(await Bun.file(`${opts.publicDir}/index.html`).text())
  })
  return app
}
