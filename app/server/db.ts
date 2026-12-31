import postgres from 'postgres'
import { handbook } from './handbook.ts'
import schema from './schema.sql' with { type: 'text' }

export const connect = (url: string, max = 10) =>
  postgres(url, {
    max,
    onnotice: () => {},
    connection: { statement_timeout: 10_000 },
    // Dates stay "YYYY-MM-DD" strings. A Date object would shift them by time zone.
    types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } },
  })
export type Db = ReturnType<typeof connect>
export type Tx = Parameters<Parameters<Db['begin']>[1]>[0]
export type Q = Db | Tx

export async function migrate(db: Db) {
  await db.unsafe(schema as unknown as string)
  for (const p of handbook)
    await db`insert into handbook (page, title, body) values (${p.page}, ${p.title}, ${p.body})
      on conflict (page) do update set title = excluded.title, body = excluded.body`
}

export async function getSetting<T>(q: Q, key: string, fallback: T): Promise<T> {
  const [row] = await q<{ value: T }[]>`select value from settings where key = ${key}`
  return row ? row.value : fallback
}
export async function setSetting(q: Q, key: string, value: unknown) {
  await q`insert into settings (key, value) values (${key}, ${q.json(value as never)})
    on conflict (key) do update set value = excluded.value`
}

/** The demo day starts at 04:00 Singapore time, when everything resets. */
export const demoDay = (now = new Date()) => new Date(now.getTime() + 4 * 36e5).toISOString().slice(0, 10)

/** Counts one use if the day's limit allows it. Safe under concurrent calls. */
export async function spend(q: Q, key: string, limit: number) {
  const rows = await q`insert into usage (day, key, count) values (${demoDay()}, ${key}, 1)
    on conflict (day, key) do update set count = usage.count + 1 where usage.count < ${limit} returning count`
  return rows.length === 1
}
export async function used(q: Q, key: string) {
  const [row] = await q<{ count: number }[]>`select count from usage where day = ${demoDay()} and key = ${key}`
  return row?.count ?? 0
}

export type EventType =
  | 'request'
  | 'draft'
  | 'draft_failed'
  | 'manual'
  | 'taken_over'
  | 'approve'
  | 'refused'
  | 'confirm'
  | 'decline'
  | 'expire'
  | 'reopen'
  | 'close'
  | 'handoff'
  | 'outcome'
  | 'ask_promise'
  | 'promise'
  | 'pause'
  | 'resume'
  | 'reset'
  | 'race'
  | 'race_failed'
  | 'sync_failed'
  | 'sync_ok'
  | 'compare'
  | 'switch'
export interface LogEvent {
  id: number
  at: Date
  type: EventType
  message: number | null
  data: Record<string, unknown>
}
/** Writes to the activity log. Pass codes and numbers only, never guest text. */
export async function record(q: Q, type: EventType, message: number | null = null, data: Record<string, unknown> = {}) {
  await q`insert into events (run_id, type, message, data)
    select max(id), ${type}, ${message}, ${q.json(data as never)} from runs`
}
