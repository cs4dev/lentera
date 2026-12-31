import postgres from 'postgres'
import { createApp } from '../app/server/app.ts'
import { connect, migrate } from '../app/server/db.ts'
import { reset, settled, writers } from '../app/server/desk.ts'
import { importAll } from '../app/server/pms.ts'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL is not set. Run: bash scripts/init.sh')

/** Each test file gets its own empty database, so files never share state. */
export async function startServer(name: string) {
  const admin = postgres(url!, { database: 'postgres', max: 1, onnotice: () => {} })
  const database = `lentera_test_${name}`
  await admin.unsafe(`drop database if exists ${database} with (force)`)
  await admin.unsafe(`create database ${database}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${database}`
  const db = connect(target.href)
  await migrate(db)
  writers.pace = 0
  let base = ''
  const app = createApp({ db, url: target.href, pms: () => `${base}/mock-pms`, publicDir: 'app/client' })
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: app.fetch })
  base = `http://127.0.0.1:${server.port}`
  await importAll(db, `${base}/mock-pms`)
  await reset(db)

  /** A browser: keeps its own visitor cookie and calls procedures as a role, over HTTP. */
  const visitor = () => {
    let cookie = ''
    const call = async (role: string, method: 'GET' | 'POST', path: string, input?: unknown) => {
      const query = method === 'GET' && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''
      const res = await fetch(`${base}/trpc/${path}${query}`, {
        method,
        headers: { 'x-role': role, cookie, ...(method === 'POST' && { 'content-type': 'application/json' }) },
        body: method === 'POST' ? JSON.stringify(input ?? {}) : undefined,
      })
      cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? ''
      // biome-ignore lint/suspicious/noExplicitAny: test responses are read field by field
      const json = (await res.json()) as any
      return {
        status: res.status,
        data: json.result?.data,
        error: json.error as { message: string; data: { reason: string } } | undefined,
      }
    }
    return {
      ask: (role: string, path: string, input?: unknown) => call(role, 'GET', path, input),
      act: (role: string, path: string, input?: unknown) => call(role, 'POST', path, input),
      /** Asks for a draft and waits until it is written. */
      draft: async (id: string, redraft = false, instruction?: string) => {
        const started = await call('associate', 'POST', 'desk.draft', { id, redraft, instruction })
        await settled()
        return { ...started, message: (await call('associate', 'GET', 'desk.message', { id })).data }
      },
    }
  }
  const stop = async () => {
    await settled()
    await server.stop(true)
    await db.end()
  }
  return { db, base, url: target.href, visitor, stop }
}
