// A mock property management system with its own HTTP API, and the importer that reads it.
import { Hono } from 'hono'
import { catalogue, nights } from '../shared/catalogue.ts'
import { type Db, getSetting, record, setSetting } from './db.ts'
import { Known, log } from './env.ts'
import { Refused } from './refused.ts'
import { lockOrder } from './reservations.ts'
import { profiles, reservations, soldElsewhere } from './seed.ts'

const token = crypto.randomUUID()
// ponytail: the mock's state is in memory. It stands in for someone else's server.
let hangNext = false
let revision = 0
export const failNextInventoryCall = () => {
  hangNext = true
}

const inventory = () =>
  nights('2027-01-14', '2027-01-29').flatMap((date) =>
    catalogue.map((c) => {
      const later = revision > 0 && ['SPA-DEEP 2027-01-16', 'EXP-REEF 2027-01-17'].includes(`${c.sku} ${date}`) ? 1 : 0
      return { sku: c.sku, date, places: c.perDay - (soldElsewhere[`${c.sku} ${date}`] ?? 0) - later }
    }),
  )

export const mockPms = new Hono()
mockPms.use(async (c, next) => {
  if (c.req.header('authorization') !== `Bearer ${token}`) return c.json({ error: 'Not allowed' }, 401)
  await next()
})
mockPms.get('/reservations', (c) => c.json(reservations))
mockPms.get('/profiles', (c) => c.json(profiles))
mockPms.get('/inventory', async (c) => {
  if (hangNext) {
    hangNext = false
    revision = 1
    await Bun.sleep(5000)
  }
  return c.json(inventory())
})

export interface SyncState {
  ok: boolean
  lastOk: string | null
  failedAt: string | null
  counts: { reservations: number; profiles: number; inventory: number; changed: number; added: number } | null
}
export const syncState = (db: Parameters<typeof getSetting>[0]) =>
  getSetting<SyncState>(db, 'sync', { ok: false, lastOk: null, failedAt: null, counts: null })

/** Reads reservations, profiles, then inventory. Rows are matched by key, so a replay adds nothing. */
export async function importAll(db: Db, base: string, timeoutMs = 1500) {
  const before = await syncState(db)
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${base}/${path}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) throw new Known(`Property system answered ${res.status}`)
    return res.json() as Promise<T>
  }
  try {
    const res = await get<typeof reservations>('reservations')
    const people = await get<typeof profiles>('profiles')
    const stock = await get<ReturnType<typeof inventory>>('inventory')
    const counts = await db.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(4311)` // never during a reset
      for (const r of res)
        await tx`insert into reservations ${tx(r, 'id', 'room', 'party', 'arrive', 'depart')} on conflict (id) do update
          set room = excluded.room, party = excluded.party, arrive = excluded.arrive, depart = excluded.depart`
      for (const p of people)
        await tx`insert into profiles ${tx(p, 'id', 'name', 'phone', 'notes')} on conflict (id) do update
          set name = excluded.name, phone = excluded.phone, notes = excluded.notes`
      const rows = stock.map((s) => ({ pool: 'guest', sku: s.sku, date: s.date, capacity: s.places })).sort(lockOrder)
      // Never drops below what is already held here: those places are promised to guests.
      const touched = await tx<{ added: boolean }[]>`
        insert into inventory ${tx(rows, 'pool', 'sku', 'date', 'capacity')}
        on conflict (pool, sku, date) do update set capacity = greatest(excluded.capacity, inventory.held)
        where inventory.capacity <> greatest(excluded.capacity, inventory.held) returning (xmax = 0) as added`
      const added = touched.filter((t) => t.added).length
      return {
        reservations: res.length,
        profiles: people.length,
        inventory: rows.length,
        added,
        changed: touched.length - added,
      }
    })
    const state: SyncState = { ok: true, lastOk: new Date().toISOString(), failedAt: null, counts }
    await setSetting(db, 'sync', state)
    if (before.lastOk) await record(db, 'sync_ok', null, counts)
    return state
  } catch (error) {
    log.error('property system import failed', error)
    const state: SyncState = { ...before, ok: false, failedAt: new Date().toISOString() }
    await setSetting(db, 'sync', state)
    if (before.lastOk) await record(db, 'sync_failed')
    throw new Refused('unavailable', 'The property system did not answer in time. New holds are paused.')
  }
}

/** A failed import would pause holds for everyone until someone retried, so it retries by itself. */
export async function retryImport(db: Db, base: string) {
  const { ok, failedAt } = await syncState(db)
  if (ok || !failedAt || Date.now() - Date.parse(failedAt) < 5 * 60_000) return
  await importAll(db, base).catch((e) => {
    if (!(e instanceof Refused)) throw e
  })
}
