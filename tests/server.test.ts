import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { demoDay, spend, type Tx } from '../app/server/db.ts'
import { ALL_REQUESTS_A_DAY, abortDrafts, reset, restoreIdle, settled, tick, writers } from '../app/server/desk.ts'
import { env, Known, log } from '../app/server/env.ts'
import { importAll, retryImport } from '../app/server/pms.ts'
import { runRace } from '../app/server/race.ts'
import { switchProvider } from '../app/server/reservations.ts'
import { samples } from '../app/server/seed.ts'
import { startServer } from './setup.ts'

let s: Awaited<ReturnType<typeof startServer>>
const realLive = writers.live
beforeAll(async () => {
  s = await startServer('server')
})
afterAll(() => s.stop())
beforeEach(async () => {
  env.live = false
  writers.live = realLive
  await s.db`delete from usage`
  await s.db`delete from settings where key in ('provider', 'race', 'compare', 'compare_fault')`
  await reset(s.db)
})

const held = async (sku: string, date: string) =>
  (
    await s.db<{ held: number }[]>`select held from inventory where pool = 'guest' and sku = ${sku} and date = ${date}`
  )[0]!.held
/** Held places always equal the sum of live holds. */
const ledgerAgrees = async () => {
  const rows = await s.db`select i.sku from inventory i left join holds h
    on h.pool = i.pool and h.sku = i.sku and h.date = i.date and h.status <> 'released'
    group by i.pool, i.sku, i.date having i.held <> coalesce(sum(h.qty), 0) or i.held > i.capacity`
  expect(rows).toHaveLength(0)
}
const approveElena = async (v = s.visitor()) => {
  await v.draft('m1')
  await v.draft('m1', true)
  expect((await v.act('associate', 'desk.approve', { id: 'm1' })).status).toBe(200)
  return v
}

test('AC-2 a guest page and its response hold one guest only; roles keep to their own procedures', async () => {
  const v = s.visitor()
  expect((await v.ask('guest', 'guest.list')).data).toHaveLength(6)
  const page = await v.ask('guest', 'guest.stay', { stay: 'elena' })
  expect(page.data.requests).toHaveLength(1)
  const wire = JSON.stringify(page.data)
  for (const other of ['Tomas', 'Priya', 'Keane', 'draft', 'checks', 'summary', 'locked'])
    expect(wire).not.toContain(other)
  expect((await v.ask('guest', 'guest.stay', { stay: 'priya' })).status).toBe(404)
  for (const [role, path] of [
    ['guest', 'desk.inbox'],
    ['associate', 'manager.queue'],
    ['manager', 'owner.activity'],
    ['owner', 'desk.inbox'],
    ['', 'guest.list'],
  ])
    expect((await v.ask(role!, path!)).status, `${role} ${path}`).toBe(403)
  expect((await v.act('associate', 'manager.decide', { id: 'm6', authorise: true })).status).toBe(403)
})

test('AC-3 requests: 500 characters, three a day, private to the visitor who wrote them', async () => {
  const [me, other] = [s.visitor(), s.visitor()]
  const send = (body: string) => me.act('guest', 'guest.send', { stay: 'maya', body, ticks: [] })
  expect((await send('x'.repeat(501))).status).toBe(400)
  expect((await send('   ')).status).toBe(400)
  const { id } = (await send('Could we have a spa treatment for two on 16 January?')).data
  expect((await me.ask('associate', 'desk.inbox')).data[0].id).toBe(id)
  await other.ask('associate', 'desk.inbox') // sets the other visitor's cookie
  expect(JSON.stringify((await other.ask('associate', 'desk.inbox')).data)).not.toContain(id)
  expect((await other.ask('associate', 'desk.message', { id })).status).toBe(404)
  expect((await other.act('associate', 'desk.draft', { id, redraft: false })).status).toBe(404)
  expect(JSON.stringify((await other.ask('guest', 'guest.stay', { stay: 'maya' })).data.requests)).toBe('[]')
  await send('two')
  await send('three')
  const fourth = await send('four')
  expect(fourth.status).toBe(429)
  expect(fourth.error?.data.reason).toBe('limit')

  // The whole journey: staff approve, the guest reads the reply and confirms.
  await me.draft(id)
  expect((await me.act('associate', 'desk.approve', { id })).status).toBe(200)
  const seen = (await me.ask('guest', 'guest.stay', { stay: 'maya' })).data.requests.find(
    (r: { id: string }) => r.id === id,
  )
  expect(seen.status).toBe('held')
  expect(seen.reply).toStartWith('Dear Maya')
  expect((await me.act('guest', 'guest.confirm', { stay: 'elena', id })).status).toBe(404)
  expect((await me.act('guest', 'guest.confirm', { stay: 'maya', id })).status).toBe(200)
  await ledgerAgrees()
})

test('AC-4 a failed draft can be retried or written by hand', async () => {
  const v = s.visitor()
  env.live = true
  writers.live = async () => {
    throw new Error('model unavailable')
  }
  expect((await v.draft('m5')).message.state).toBe('failed')
  expect((await v.act('associate', 'desk.writeByHand', { id: 'm5' })).status).toBe(200)
  const m = (await v.ask('associate', 'desk.message', { id: 'm5' })).data
  expect(m.source).toBe('person')
  const reply = 'Dear Hana,\n\nOur Prenatal massage on 22 January is $130.'
  const draft = { ...m.draft, reply, offers: [{ sku: 'SPA-PRENATAL', date: '2027-01-22', qty: 1, why: '' }] }
  expect((await v.act('associate', 'desk.save', { id: 'm5', version: m.version, draft })).status).toBe(200)
  expect((await v.act('associate', 'desk.approve', { id: 'm5' })).status).toBe(200)
})

test('AC-5 a person can find and attach the handbook page behind a sentence', async () => {
  const v = s.visitor()
  await v.draft('m1')
  const m = (await v.draft('m1', true)).message
  const claim = 'Children aged 8 and over are welcome with an adult.'
  const draft = { ...m.draft, reply: `${m.draft.reply}\n${claim}` }
  await v.act('associate', 'desk.save', { id: 'm1', version: m.version, draft })
  expect((await v.act('associate', 'desk.approve', { id: 'm1' })).status).toBe(409)
  expect((await v.act('associate', 'desk.findSource', { id: 'm1', claim })).status).toBe(200)
  const after = (await v.ask('associate', 'desk.message', { id: 'm1' })).data
  expect(after.draft.sources.at(-1).page).toBe(6)
  expect((await v.act('associate', 'desk.approve', { id: 'm1' })).status).toBe(200)
})

test('AC-6 the server refuses a failing reply even when the browser sends it directly', async () => {
  const v = s.visitor()
  const { message } = await v.draft('m1')
  expect(message.state).toBe('problem')
  expect((await v.act('associate', 'desk.approve', { id: 'm1', draft: message.draft })).status).toBe(409)
  expect((await v.act('associate', 'desk.approve', { id: 'm1', draft: { reply: 1 } })).status).toBe(400)
  expect(await held('SPA-DUO', '2027-01-15')).toBe(0)
})

test('AC-7 unsafe extras come back with the reason', async () => {
  const v = s.visitor()
  const list = (await v.ask('associate', 'desk.offers', { id: 'm1', date: '2027-01-15' })).data as {
    sku: string
    ruledOut: string[]
  }[]
  expect(list.filter((o) => o.ruledOut.length).map((o) => o.sku)).toEqual(['SPA-DUO', 'DIN-BEACH'])
})

test('AC-1 AC-2 an unexplained health matter leaves only transfers, in the list and on approval', async () => {
  const v = s.visitor()
  const body = 'I am coeliac. Garden dinner on the 16th please'
  const { id } = (await v.act('guest', 'guest.send', { stay: 'maya', body, ticks: [] })).data
  const list = (await v.ask('associate', 'desk.offers', { id, date: '2027-01-16' })).data as {
    sku: string
    ruledOut: string[]
  }[]
  expect(list.filter((o) => !o.ruledOut.length).map((o) => o.sku)).toEqual(['TRF-BOAT', 'TRF-CAR'])
  const { message } = await v.draft(id)
  expect(message.draft.offers).toEqual([])
  const draft = {
    ...message.draft,
    reply: 'Dear Maya,\n\nOur Plant-based garden dinner on 16 January is $75.',
    offers: [{ sku: 'DIN-GARDEN', date: '2027-01-16', qty: 1, why: '' }],
  }
  expect((await v.act('associate', 'desk.approve', { id, draft })).status).toBe(409)
  expect(await held('DIN-GARDEN', '2027-01-16')).toBe(0)
})

test('AC-19 AC-20 ticks are kept, repeated to the guest, shown to staff and enforced on approval', async () => {
  const v = s.visitor()
  const home = async (stay: string) => (await v.ask('guest', 'guest.stay', { stay })).data
  expect((await home('hana')).exampleTicks).toEqual(['pregnancy'])
  expect((await home('marcus')).exampleTicks).toEqual([])

  const body = 'A massage together for two on 16 January please'
  const send = (ticks?: string[]) => v.act('guest', 'guest.send', { stay: 'maya', body, ticks })
  for (const bad of [['vegan or vegetarian'], ['<b>'], undefined]) expect((await send(bad)).status).toBe(400)
  const { id } = (await send(['cannot swim', 'nut allergy', 'nut allergy'])).data
  const ticks = ['nut allergy', 'cannot swim']
  expect((await home('maya')).requests[0].ticks).toEqual(ticks)

  const { message } = await v.draft(id)
  expect(message.ticks).toEqual(ticks)
  expect(message.conditions).toEqual(ticks)
  expect(message.draft.offers.map((o: { sku: string }) => o.sku)).not.toContain('SPA-DUO')
  const list = (await v.ask('associate', 'desk.offers', { id, date: '2027-01-16' })).data
  expect(list.find((o: { sku: string }) => o.sku === 'SPA-DUO').ruledOut).toEqual(['nut allergy'])
  const draft = {
    ...message.draft,
    reply: 'Dear Maya,\n\nOur Couples oil ritual on 16 January is $340.',
    offers: [{ sku: 'SPA-DUO', date: '2027-01-16', qty: 1, why: '' }],
  }
  expect((await v.act('associate', 'desk.approve', { id, draft })).status).toBe(409)
  expect(await held('SPA-DUO', '2027-01-16')).toBe(0)

  expect((await v.act('associate', 'desk.handOver', { id })).status).toBe(200)
  const queue = (await v.ask('manager', 'manager.queue')).data
  expect(queue.find((x: { id: string }) => x.id === id).ticks).toEqual(ticks)
})

test('AC-8 the last place goes to the first approval; the other keeps their text and holds nothing', async () => {
  const [a, b] = [s.visitor(), s.visitor()]
  await s.db`update inventory set capacity = 1 where pool = 'guest' and sku = 'SPA-HERBAL' and date = '2027-01-15'`
  const { id } = (
    await b.act('guest', 'guest.send', {
      stay: 'maya',
      body: 'Herbal compress and a garden dinner on 15 January please',
      ticks: [],
    })
  ).data
  const mine = (await b.draft(id)).message
  expect(mine.state).toBe('ready')
  await approveElena(a)
  const refused = await b.act('associate', 'desk.approve', { id, draft: mine.draft })
  expect(refused.error?.data.reason).toBe('places')
  const kept = (await b.ask('associate', 'desk.message', { id })).data
  expect(kept.draft.reply).toBe(mine.draft.reply)
  expect(kept.state).toBe('problem')
  expect(await held('DIN-GARDEN', '2027-01-15')).toBe(2) // Elena's only: the garden dinner was rolled back
  await ledgerAgrees()
  await s.db`update inventory set capacity = 2 where pool = 'guest' and sku = 'SPA-HERBAL' and date = '2027-01-15'`
})

test('AC-9 holds last 24 hours and go back exactly once', async () => {
  const v = await approveElena()
  const [m] = await s.db<
    { hours: number }[]
  >`select extract(epoch from expires_at - decided_at)::int / 3600 as hours from messages where id = 'm1'`
  expect(m!.hours).toBe(24)
  expect(await held('SPA-HERBAL', '2027-01-15')).toBe(1)
  // Guest and staff decline at the same moment, twice each.
  await Promise.all(
    [1, 2].flatMap(() => [
      v.act('guest', 'guest.decline', { stay: 'elena', id: 'm1' }),
      v.act('associate', 'desk.decline', { id: 'm1' }),
    ]),
  )
  expect(await held('SPA-HERBAL', '2027-01-15')).toBe(0)
  const [log] = await s.db<
    { n: number }[]
  >`select count(*)::int as n from events where type = 'decline' and run_id = (select max(id) from runs)`
  expect(log!.n).toBe(1)

  await v.act('associate', 'desk.reopen', { id: 'm1' })
  expect((await v.act('associate', 'desk.approve', { id: 'm1' })).status).toBe(200)
  await s.db`update messages set expires_at = now() where id = 'm1'`
  expect((await v.act('guest', 'guest.confirm', { stay: 'elena', id: 'm1' })).status).toBe(409)
  await Promise.all([tick(s.db, ''), tick(s.db, '')])
  expect(await held('SPA-HERBAL', '2027-01-15')).toBe(0)
  expect((await v.ask('guest', 'guest.stay', { stay: 'elena' })).data.requests[0].status).toBe('ended')
  // "Check and hold again" runs every check again.
  expect((await v.act('associate', 'desk.approve', { id: 'm1' })).status).toBe(200)
  await ledgerAgrees()
})

test('AC-10 only the duty manager authorises a promise, and a repeated tap is harmless', async () => {
  const v = s.visitor()
  expect((await v.draft('m6')).message.state).toBe('promising')
  expect((await v.act('associate', 'desk.approve', { id: 'm6' })).status).toBe(409)
  await v.act('associate', 'desk.askPromise', { id: 'm6' })
  const [waiting] = (await v.ask('manager', 'manager.queue')).data
  expect(waiting.promises[0]).toContain('complimentary')
  const yes = () => v.act('manager', 'manager.decide', { id: 'm6', authorise: true })
  expect((await yes()).status).toBe(200)
  expect((await yes()).status).toBe(200)
  expect((await v.act('manager', 'manager.decide', { id: 'm6', authorise: false })).status).toBe(409)
  expect((await v.act('associate', 'desk.approve', { id: 'm6' })).status).toBe(200)
  const [log] = await s.db<
    { n: number }[]
  >`select count(*)::int as n from events where type = 'promise' and run_id = (select max(id) from runs)`
  expect(log!.n).toBe(1)
})

test('AC-11 a complaint cannot be approved; the duty manager records the outcome', async () => {
  const v = s.visitor()
  const { message } = await v.draft('m3')
  expect(message.state).toBe('manager')
  expect(
    (await v.act('associate', 'desk.approve', { id: 'm3', draft: { ...message.draft, escalate: false } })).status,
  ).toBe(409)
  await v.act('associate', 'desk.handOver', { id: 'm3' })
  expect((await v.act('manager', 'manager.outcome', { id: 'm3', note: ' ' })).status).toBe(400)
  expect((await v.act('manager', 'manager.outcome', { id: 'm3', note: 'Refunding both nights.' })).status).toBe(200)
  expect((await v.ask('associate', 'desk.message', { id: 'm3' })).data.managerNote).toBe('Refunding both nights.')
  expect((await v.ask('manager', 'manager.queue')).data).toHaveLength(0)
})

test('AC-12 one person answers at a time; taking over keeps the text', async () => {
  const [a, b] = [s.visitor(), s.visitor()]
  await a.draft('m5')
  await b.ask('associate', 'desk.inbox')
  const seen = (await b.ask('associate', 'desk.message', { id: 'm5' })).data
  expect(seen.state).toBe('locked')
  expect((await b.act('associate', 'desk.approve', { id: 'm5' })).error?.data.reason).toBe('locked')
  await b.act('associate', 'desk.takeOver', { id: 'm5' })
  const taken = (await b.ask('associate', 'desk.message', { id: 'm5' })).data
  expect(taken.draft.reply).toBe(seen.draft.reply)
  expect((await a.act('associate', 'desk.approve', { id: 'm5' })).error?.data.reason).toBe('locked')
  const both = await Promise.all([1, 2].map(() => b.act('associate', 'desk.approve', { id: 'm5' })))
  expect(both.map((r) => r.status).sort()).toEqual([200, 409])
  await ledgerAgrees()
})

test('AC-13 the daily cap holds under load, scripted drafts take over, and a pause stops model calls', async () => {
  const spent = await Promise.all(Array.from({ length: 20 }, () => spend(s.db, 'test', 5)))
  expect(spent.filter(Boolean)).toHaveLength(5)

  const v = s.visitor()
  let calls = 0
  env.live = true
  writers.live = async () => {
    calls++
    return { draft: samples[4]!.first, opened: [10] }
  }
  await s.db`insert into usage values (${demoDay()}, 'drafts', ${env.draftCap - 1})`
  expect((await v.draft('m5')).message.source).toBe('live')
  expect((await v.draft('m7')).message.source).toBe('scripted')
  expect(calls).toBe(1)

  await s.db`delete from usage`
  // A draft in progress stops when the owner pauses.
  writers.live = async (job) => {
    calls++
    await new Promise((_, no) => job.signal.addEventListener('abort', () => no(new Error('stopped'))))
    throw new Error('unreachable')
  }
  await v.act('associate', 'desk.draft', { id: 'm4', redraft: false })
  expect((await v.act('owner', 'owner.pause', { reason: '' })).status).toBe(400)
  expect((await v.act('owner', 'owner.pause', { reason: 'Checking the allergy rule' })).status).toBe(200)
  await settled()
  expect((await v.ask('associate', 'desk.message', { id: 'm4' })).data.state).toBe('new')
  expect((await v.draft('m4')).error?.data.reason).toBe('paused')
  expect(calls).toBe(2)
  expect((await v.ask('associate', 'status')).data.ai.reason).toBe('Checking the allergy rule')
  expect((await v.act('associate', 'desk.writeByHand', { id: 'm4' })).status).toBe(200)
  abortDrafts()
})

test('AC-14 the log holds no guest text, survives a reset, and a new day starts a new run', async () => {
  const v = await approveElena()
  await v.act('guest', 'guest.send', { stay: 'maya', body: 'A secret surprise for my partner', ticks: ['pregnancy'] })
  await v.draft('m3')
  await v.act('associate', 'desk.handOver', { id: 'm3' })
  await v.act('manager', 'manager.outcome', { id: 'm3', note: 'Private outcome words' })
  await v.act('owner', 'owner.pause', { reason: 'Private reason words' })
  const log = JSON.stringify(await s.db`select * from events`)
  for (const word of [
    ...samples.flatMap((x) => x.stay),
    'Elena',
    'Marsh',
    'Priya',
    'secret',
    'outcome words',
    'reason words',
    'Dear',
  ])
    expect(log.toLowerCase(), word).not.toContain(`${word.toLowerCase()}"`)
  expect(log).not.toMatch(/Elena|Marsh|Priya|secret|outcome words|reason words|Dear|pregnan/)

  const events = async () => (await s.db<{ n: number }[]>`select count(*)::int as n from events`)[0]!.n
  const before = await events()
  expect(await reset(s.db)).toBe(true)
  expect(await events()).toBe(before + 1)
  const activity = (await v.ask('owner', 'owner.activity')).data
  expect(activity.empty).toBe(true)
  expect(activity.archivedRuns).toBeGreaterThan(0)
  expect(JSON.stringify(await s.db`select body from messages`)).not.toContain('secret')
  expect((await s.db`select 1 from holds`).length).toBe(0)
  // A reset does not hand out more requests.
  expect((await v.ask('guest', 'guest.stay', { stay: 'maya' })).data.left).toBe(2)

  expect(await reset(s.db, true)).toBe(false)
  await s.db`update runs set started_at = now() - interval '1 day' where ended_at is null`
  expect(await reset(s.db, true)).toBe(true)
  expect(demoDay(new Date('2027-01-01T19:59:00Z'))).toBe('2027-01-01') // 03:59 in Singapore
  expect(demoDay(new Date('2027-01-01T20:00:00Z'))).toBe('2027-01-02') // 04:00
})

test('AC-21 one visitor cannot use up, switch off or wipe the demo for others', async () => {
  const [a, b] = [s.visitor(), s.visitor()]
  const send = (v: typeof a) =>
    v.act('guest', 'guest.send', { stay: 'maya', body: 'A spa treatment please', ticks: [] })
  await s.db`insert into usage values (${demoDay()}, 'requests', ${ALL_REQUESTS_A_DAY - 1})`
  expect((await send(a)).status).toBe(200)
  expect((await send(b)).error?.data.reason).toBe('limit')
  expect((await b.ask('guest', 'guest.stay', { stay: 'maya' })).data.left).toBe(3) // the refusal cost nothing

  await a.act('owner', 'owner.pause', { reason: 'Typed by A' })
  expect((await b.ask('owner', 'status')).data.ai).toMatchObject({ paused: false, reason: '' })
  expect((await b.draft('m5')).message.state).toBe('ready')

  expect((await a.act('owner', 'owner.reset')).status).toBe(404)
  expect((await b.act('guest', 'guest.resetRequests')).status).toBe(404)
  expect((await a.ask('owner', 'status')).data.ai.paused).toBe(true)
  await reset(s.db)
  expect((await a.ask('owner', 'status')).data.ai.paused).toBe(false)
  expect(await s.db`select 1 from settings where key like 'ai:%'`).toHaveLength(0)

  await a.act('associate', 'desk.handOver', { id: 'm3' })
  await a.act('manager', 'manager.outcome', { id: 'm3', note: 'Words typed by A' })
  const note = async (v: typeof a) => (await v.ask('associate', 'desk.message', { id: 'm3' })).data.managerNote
  expect(await note(a)).toBe('Words typed by A')
  expect(await note(b)).toBe('The outcome is recorded.')
})

test('AC-21 an idle sample message starts fresh and gives its places back, booked ones too', async () => {
  const v = await approveElena()
  await v.act('guest', 'guest.confirm', { stay: 'elena', id: 'm1' })
  const places = async () => (await s.db`select sum(held)::int as n from inventory where pool = 'guest'`)[0]!.n
  const mine = (await v.act('guest', 'guest.send', { stay: 'maya', body: 'Hello', ticks: [] })).data.id
  await v.act('associate', 'desk.writeByHand', { id: mine })
  expect(await places()).toBeGreaterThan(0)
  await restoreIdle(s.db)
  expect((await v.ask('associate', 'desk.message', { id: 'm1' })).data.status).toBe('booked')

  await s.db`update messages set locked_at = now() - interval '31 minutes' where locked_at is not null`
  await Promise.all([restoreIdle(s.db), restoreIdle(s.db)])
  expect((await v.ask('associate', 'desk.message', { id: 'm1' })).data).toMatchObject({ status: 'open', draft: null })
  expect((await v.ask('associate', 'desk.message', { id: mine })).data.draft).not.toBeNull()
  expect(await places()).toBe(0)
  await ledgerAgrees()
  await approveElena(v)
  await ledgerAgrees()
})

test('an import locks places in the same order as an approval, so neither can deadlock the other', async () => {
  const lock = (tx: Tx, sku: string) =>
    tx`select 1 from inventory where pool = 'guest' and sku = ${sku} and date = '2027-01-14' for update`
  let importing: Promise<unknown> | undefined
  await s.db.begin(async (tx) => {
    await lock(tx, 'DIN-BEACH') // the first place in the shared order
    importing = importAll(s.db, `${s.base}/mock-pms`)
    await Bun.sleep(300) // the import now waits for that place and must hold no later one
    await lock(tx, 'SPA-DEEP')
  })
  expect(await importing).toMatchObject({ ok: true })
})

test('AC-22 the log keeps the kind of an error and drops its text', () => {
  const lines: string[] = []
  const write = process.stdout.write
  process.stdout.write = ((line: string) => lines.push(line) > 0) as typeof write
  try {
    log.error('a', new SyntaxError('Unexpected "Elena is allergic"'))
    log.error('b', Object.assign(new Error('bad value Elena'), { code: '22P02' }))
    log.error('c', new Known('No usable draft (refusal)'))
  } finally {
    process.stdout.write = write
  }
  expect(lines.join('')).not.toContain('Elena')
  expect(JSON.parse(lines[0]!).error).toBe('SyntaxError')
  expect(JSON.parse(lines[0]!).place).toMatch(/server\.test\.ts:\d+/)
  expect(JSON.parse(lines[1]!).code).toBe('22P02')
  expect(JSON.parse(lines[2]!).error).toBe('No usable draft (refusal)')
})

test('AC-15 100 approvals for one place: one hold, 99 refusals, on both services', async () => {
  for (const service of ['legacy', 'internal'] as const) {
    if (service === 'internal') await switchProvider(s.db, 'internal')
    expect(await runRace(s.db, s.url)).toMatchObject({
      sent: 100,
      held: 1,
      refused: 99,
      left: 0,
      overbooked: 0,
      passed: true,
    })
    expect(await runRace(s.db, s.url, 100, 10)).toMatchObject({ held: 10, refused: 90, passed: true })
  }
  await ledgerAgrees()
  expect((await s.db`select 1 from messages where pool like 'test-%'`).length).toBe(0)
  const v = s.visitor()
  const both = await Promise.all([v.act('owner', 'owner.race'), v.act('owner', 'owner.race')])
  expect(both.map((r) => r.status).sort()).toEqual([200, 429])
  expect((await v.act('owner', 'owner.race')).status).toBe(429)
}, 60_000)

test('AC-16 revenue counts confirmed bookings only', async () => {
  const v = await approveElena()
  const read = async () => (await v.ask('owner', 'owner.activity')).data.metrics
  expect(await read()).toMatchObject({ revenue: 0, onHold: 440, offered: 2, booked: 0, conversion: 0 })
  await v.act('guest', 'guest.confirm', { stay: 'elena', id: 'm1' })
  expect(await read()).toMatchObject({ revenue: 440, onHold: 0, booked: 2, conversion: 100 })
  const score = (await v.ask('owner', 'owner.evaluation')).data
  expect(score).toMatchObject({ cases: 7, current: { failed: 4, unsafe: 1 }, candidate: { failed: 1, unsafe: 1 } })
})

test('AC-17 a timeout pauses new holds until a retry works, and a replay adds nothing', async () => {
  const v = s.visitor()
  await v.draft('m5')
  const failed = (await v.act('owner', 'owner.simulateTimeout')).data
  expect(failed.ok).toBe(false)
  expect(failed.lastOk).toBeTruthy()
  expect((await v.ask('associate', 'desk.message', { id: 'm5' })).data.state).toBe('paused')
  expect((await v.act('associate', 'desk.approve', { id: 'm5' })).error?.data.reason).toBe('unavailable')
  const rows = async () => (await s.db<{ n: number }[]>`select count(*)::int as n from inventory`)[0]!.n
  const before = await rows()
  const ok = (await v.act('owner', 'owner.importNow')).data
  expect(ok.counts).toMatchObject({ reservations: 8, profiles: 8, inventory: 176, changed: 2, added: 0 })
  expect((await v.act('owner', 'owner.importNow')).data.counts).toMatchObject({ changed: 0, added: 0 })
  expect(await rows()).toBe(before)
  expect((await v.act('associate', 'desk.approve', { id: 'm5' })).status).toBe(200)
  await v.act('owner', 'owner.simulateTimeout')
  await retryImport(s.db, `${s.base}/mock-pms`)
  expect((await v.ask('owner', 'owner.sync')).data.ok).toBe(false) // too soon
  await s.db`update settings set value = value || '{"failedAt":"2026-01-01T00:00:00Z"}' where key = 'sync'`
  await retryImport(s.db, `${s.base}/mock-pms`)
  expect((await v.ask('owner', 'owner.sync')).data.ok).toBe(true)
  expect((await fetch(`${s.base}/mock-pms/profiles`)).status).toBe(401)
}, 20_000)

test('AC-18 a mismatch blocks the switch; switching and going back keep every booking and hold', async () => {
  const v = await approveElena()
  await v.act('guest', 'guest.confirm', { stay: 'elena', id: 'm1' })
  await v.draft('m5')
  await v.act('associate', 'desk.approve', { id: 'm5' })
  expect((await v.act('owner', 'owner.compare', { fault: true })).data).toMatchObject({ matched: 11, total: 12 })
  expect((await v.act('owner', 'owner.switchService', { to: 'internal' })).status).toBe(409)
  expect((await v.ask('owner', 'owner.service')).data.active).toBe('legacy')
  expect((await v.act('owner', 'owner.compare', { fault: false })).data).toMatchObject({ matched: 12, total: 12 })
  const there = (await v.act('owner', 'owner.switchService', { to: 'internal' })).data
  expect(there).toMatchObject({ active: 'internal', holds: 2, bookings: 2 })
  const back = (await v.act('owner', 'owner.switchService', { to: 'legacy' })).data
  expect(back).toMatchObject({ active: 'legacy', holds: 2, bookings: 2 })
  await ledgerAgrees()
  const types = (await v.ask('owner', 'owner.activity')).data.log.map((e: { type: string }) => e.type)
  expect(types.filter((x: string) => x === 'switch')).toHaveLength(2)
}, 20_000)

test('other sites cannot post here', async () => {
  const res = await fetch(`${s.base}/trpc/owner.resume`, {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'text/plain', origin: 'https://evil.example', 'x-role': 'owner' },
  })
  expect(res.status).toBe(403)
})
