// 100 approvals for one place, through the same approve() the inbox uses (AC-15).

import type { Draft } from '../shared/checks.ts'
import { connect, type Db, record } from './db.ts'
import { approve } from './desk.ts'
import { log } from './env.ts'
import { Refused } from './refused.ts'

export interface RaceResult {
  sent: number
  held: number
  refused: number
  left: number
  overbooked: number
  connections: number
  passed: boolean
  at: string
}
const LINE = { sku: 'SPA-HERBAL', date: '2027-01-16' }
const draft: Draft = {
  summary: 'Test',
  needs: [],
  offers: [{ ...LINE, qty: 1, why: '' }],
  sources: [],
  escalate: false,
  escalateReason: '',
  reply: 'The Herbal compress for two on 16 January is $290.',
}

/** Reserves the only test slot: running now, or finished less than a minute ago, means wait. */
async function reserve(db: Db) {
  const rows = await db`insert into settings (key, value)
    values ('race', jsonb_build_object('until', now() + interval '2 minutes'))
    on conflict (key) do update set value = excluded.value
    where (settings.value->>'until')::timestamptz <= now() returning key`
  if (!rows.length) throw new Refused('limit', 'A test is running or has just finished. Try again in a minute.')
}

export async function runRace(db: Db, url: string, sent = 100, capacity = 1): Promise<RaceResult> {
  const pool = `test-${crypto.randomUUID()}`
  const connections = 40
  const crowd = connect(url, connections)
  try {
    await db`insert into inventory (pool, sku, date, capacity) values (${pool}, ${LINE.sku}, ${LINE.date}, ${capacity})`
    const ids = Array.from({ length: sent }, (_, i) => `${pool}-${i}`)
    await db`insert into messages (id, number, run_id, pool, stay_id, subject, body, draft)
      select id, 0, (select max(id) from runs), ${pool}, 'maya', '', '', ${db.json(draft as never)}
      from unnest(${ids}::text[]) as id`
    // Open the connections first, so the approvals compete instead of queueing for a login.
    await Promise.all(Array.from({ length: connections }, () => crowd`select pg_sleep(0.05)`))
    const answers = await Promise.allSettled(ids.map((id) => approve(crowd, id, 'race')))
    const broken = answers.find(
      (a) => a.status === 'rejected' && !(a.reason instanceof Refused && a.reason.code === 'places'),
    )
    if (broken?.status === 'rejected') throw broken.reason
    // Count what the database holds, not what the callers were told.
    const [r] = await db<{ held: number; left: number }[]>`select
      (select coalesce(sum(qty), 0)::int from holds where pool = ${pool} and status <> 'released') as held,
      (select capacity - held from inventory where pool = ${pool}) as left`
    const refused = answers.filter((a) => a.status === 'rejected').length
    const overbooked = Math.max(0, r!.held - capacity)
    return {
      sent,
      held: r!.held,
      refused,
      left: r!.left,
      overbooked,
      connections,
      at: new Date().toISOString(),
      passed:
        r!.held === Math.min(capacity, sent) &&
        refused === sent - r!.held &&
        r!.left === capacity - r!.held &&
        !overbooked,
    }
  } finally {
    await crowd.end({ timeout: 2 }).catch((e) => log.error('race connections', e))
    await db`delete from messages where pool = ${pool}` // hard-delete: SPEC §4 (test rows)
    await db`delete from inventory where pool = ${pool}` // hard-delete: SPEC §4 (test rows)
  }
}

export async function raceTest(db: Db, url: string) {
  await reserve(db)
  try {
    const result = await runRace(db, url)
    await record(db, 'race', null, { ...result })
    return result
  } catch (error) {
    log.error('race test', error)
    await record(db, 'race_failed')
    throw new Refused('unavailable', 'The database did not answer in time, so there is no result.')
  } finally {
    await db`update settings set value = jsonb_build_object('until', now() + interval '60 seconds') where key = 'race'`
  }
}
