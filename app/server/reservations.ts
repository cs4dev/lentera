// Two reservation services behind one interface, over the same bookings (SPEC §4).
// legacy: one lock for the whole pool, then adds up every hold.
// internal: one conditional update per line.
import { catalogue, extras, linePrice } from '../shared/catalogue.ts'
import { type Db, getSetting, type Q, record, setSetting, type Tx } from './db.ts'
import { Refused } from './refused.ts'

export interface Line {
  sku: string
  date: string
  qty: number
}
export interface ReservationService {
  left(q: Q, pool: string, from: string, to: string): Promise<Map<string, number>>
  /** Takes the places, or returns false. Replaying the same line takes nothing more. */
  take(tx: Tx, messageId: string, pool: string, line: Line): Promise<boolean>
}
/** Places are always locked in this order, so two transactions can never wait on each other. */
export const lockOrder = (a: { sku: string; date: string }, b: { sku: string; date: string }) =>
  key(a.sku, a.date) < key(b.sku, b.date) ? -1 : 1
const key = (sku: string, date: string) => `${sku} ${date}`
const toMap = (rows: Iterable<{ sku: string; date: string; left: number }>) =>
  new Map([...rows].map((r) => [key(r.sku, r.date), r.left]))

const addHold = async (tx: Tx, messageId: string, pool: string, o: Line) =>
  (
    await tx`insert into holds (message_id, pool, sku, date, qty, price)
      values (${messageId}, ${pool}, ${o.sku}, ${o.date}, ${o.qty}, ${linePrice(o)})
      on conflict (message_id, sku, date) where status <> 'released' do nothing returning id`
  ).length === 1
const count = async (tx: Tx, pool: string, o: Line) =>
  (
    await tx`update inventory set held = held + ${o.qty}
      where pool = ${pool} and sku = ${o.sku} and date = ${o.date} and held + ${o.qty} <= capacity returning held`
  ).length === 1

export const internal: ReservationService = {
  left: async (q, pool, from, to) =>
    toMap(
      await q<{ sku: string; date: string; left: number }[]>`select sku, date, capacity - held as left
        from inventory where pool = ${pool} and date between ${from} and ${to}`,
    ),
  take: async (tx, id, pool, o) => !(await addHold(tx, id, pool, o)) || (await count(tx, pool, o)),
}
export const legacy: ReservationService = {
  left: async (q, pool, from, to) =>
    toMap(
      await q<{ sku: string; date: string; left: number }[]>`
        select i.sku, i.date, (i.capacity - coalesce(sum(h.qty), 0))::int as left
        from inventory i left join holds h
          on h.pool = i.pool and h.sku = i.sku and h.date = i.date and h.status <> 'released'
        where i.pool = ${pool} and i.date between ${from} and ${to} group by i.pool, i.sku, i.date`,
    ),
  take: async (tx, id, pool, o) => {
    await tx`select pg_advisory_xact_lock(hashtext(${pool}))`
    const left = (await legacy.left(tx, pool, o.date, o.date)).get(key(o.sku, o.date)) ?? 0
    if (!(await addHold(tx, id, pool, o))) return true
    return o.qty <= left && (await count(tx, pool, o))
  },
}
export type ProviderName = 'legacy' | 'internal'
const services: Record<ProviderName, ReservationService> = { legacy, internal }
export const activeProvider = async (q: Q) => getSetting<ProviderName>(q, 'provider', 'legacy')
export const activeService = async (q: Q) => services[await activeProvider(q)]

/** Gives held places back, and booked ones when asked. Each is released exactly once, whoever asks first. */
export async function release(tx: Tx, messageId: string, bookedToo = false) {
  const rows = await tx<{ pool: string; sku: string; date: string; qty: number }[]>`update holds
    set status = 'released' where message_id = ${messageId} and status in ('held', ${bookedToo ? 'booked' : 'held'}) returning pool, sku, date, qty`
  for (const h of [...rows].sort(lockOrder))
    await tx`update inventory set held = held - ${h.qty}
      where pool = ${h.pool} and sku = ${h.sku} and date = ${h.date}`
  return rows.length
}

export interface Comparison {
  matched: number
  total: number
  at: string
  mismatch?: { sku: string; date: string; legacy: number; internal: number }
}
class Undo extends Error {}

/** Twelve lines, asked of both services inside transactions that are always rolled back. */
const cases: Line[] = [
  { sku: 'DIN-GARDEN', date: '2027-01-17', qty: 3 },
  { sku: 'EXP-MANGROVE', date: '2027-01-21', qty: 4 },
  { sku: 'EXP-MANGROVE', date: '2027-01-22', qty: 4 },
  { sku: 'DIN-BEACH', date: '2027-01-15', qty: 1 },
  ...catalogue.slice(0, 8).map((c, i) => ({ sku: c.sku, date: `2027-01-${15 + i}`, qty: 1 })),
]

async function ask(db: Db, service: ReservationService, line: Line) {
  let answer = { left: 0, price: 0, taken: false, replayAdds: 0 }
  await db
    .begin(async (tx) => {
      const id = `compare-${crypto.randomUUID()}`
      await tx`insert into messages (id, number, run_id, pool, stay_id, subject, body)
        select ${id}, 0, max(id), 'compare', (select min(id) from reservations), '', '' from runs`
      const left = (await service.left(tx, 'guest', line.date, line.date)).get(key(line.sku, line.date)) ?? 0
      const taken = await service.take(tx, id, 'guest', line)
      const held = async () =>
        (
          await tx<{ held: number }[]>`select held from inventory
          where pool = 'guest' and sku = ${line.sku} and date = ${line.date}`
        )[0]?.held ?? 0
      const before = await held()
      if (taken) await service.take(tx, id, 'guest', line)
      answer = { left, price: linePrice(line), taken, replayAdds: (await held()) - before }
      throw new Undo()
    })
    .catch((e) => {
      if (!(e instanceof Undo)) throw e
    })
  return answer
}

/** `fault` makes the internal service misread one line, to show that a mismatch blocks the switch. */
export async function compare(db: Db, fault: boolean): Promise<Comparison> {
  let matched = 0
  let mismatch: Comparison['mismatch']
  for (const [i, line] of cases.entries()) {
    const a = await ask(db, legacy, line)
    const b = await ask(db, internal, line)
    if (fault && i === 0) b.left += 1
    if (JSON.stringify(a) === JSON.stringify(b) && a.replayAdds === 0) matched++
    else mismatch ??= { sku: line.sku, date: line.date, legacy: a.left, internal: b.left }
  }
  const result: Comparison = { matched, total: cases.length, at: new Date().toISOString(), mismatch }
  await setSetting(db, 'compare', result)
  await setSetting(db, 'compare_fault', fault)
  await record(db, 'compare', null, { matched, total: cases.length })
  return result
}

const ledger = async (q: Q) =>
  (
    await q<{ holds: number; bookings: number; places: number }[]>`select
      (count(*) filter (where status = 'held'))::int as holds,
      (count(*) filter (where status = 'booked'))::int as bookings,
      coalesce(sum(qty) filter (where status <> 'released'), 0)::int as places
    from holds where pool = 'guest'`
  )[0]!

/** Switching to internal re-runs the comparison and refuses on any mismatch. Going back is always allowed. */
export async function switchProvider(db: Db, to: ProviderName) {
  if (to === 'internal') {
    const result = await compare(db, await getSetting(db, 'compare_fault', false))
    if (result.matched !== result.total)
      throw new Refused('conflict', 'The two services do not match. Nothing changed.')
  }
  return db.begin(async (tx) => {
    const before = await ledger(tx)
    await setSetting(tx, 'provider', to)
    await record(tx, 'switch', null, { to, ...before })
    return { active: to, ...before }
  })
}
export const providerState = async (q: Q) => ({
  active: await activeProvider(q),
  ...(await ledger(q)),
  reservations: (await q<{ n: number }[]>`select count(*)::int as n from reservations`)[0]!.n,
  compare: await getSetting<Comparison | null>(q, 'compare', null),
})
export const extraName = (sku: string) => extras.get(sku)?.name ?? sku
