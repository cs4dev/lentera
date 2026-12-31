import { resolve } from 'node:path'
import { createApp } from './app.ts'
import { connect, migrate } from './db.ts'
import { reset, tick } from './desk.ts'
import { env, log } from './env.ts'
import { importAll } from './pms.ts'

const url = env.databaseUrl()
const db = connect(url)
await migrate(db)

const app = createApp({
  db,
  url,
  pms: () => `http://127.0.0.1:${env.port()}/mock-pms`,
  publicDir: resolve('dist/public'),
})
const server = Bun.serve({ port: env.port(), hostname: env.host, idleTimeout: 60, fetch: app.fetch })

await importAll(db, `http://127.0.0.1:${env.port()}/mock-pms`)
await reset(db, true)
await tick(db)
const timer = setInterval(() => tick(db).catch((e) => log.error('tick', e)), 30_000)
log.info('Lentera is ready', { url: `http://${env.host}:${env.port()}`, drafts: env.live ? 'live' : 'scripted' })

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, async () => {
    clearInterval(timer)
    await server.stop()
    await db.end({ timeout: 5 })
    process.exit(0)
  })
