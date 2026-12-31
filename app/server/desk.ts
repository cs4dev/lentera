// Every rule about messages, replies, holds and decisions. Routes only call in here.
import { catalogue, extras, longDate, nights, type Tick, tickNames, total } from '../shared/catalogue.ts'
import {
  type CheckContext,
  type CheckResult,
  check,
  claimIn,
  conditions,
  type Draft,
  emptyDraft,
  promiseSentences,
  redact,
} from '../shared/checks.ts'
import { draftSchema } from '../shared/draft-schema.ts'
import { type Db, demoDay, getSetting, type Q, record, setSetting, spend, used } from './db.ts'
import { type Job, type Page, type Step, writeLive, writeScripted } from './draft.ts'
import { env, log } from './env.ts'
import { handbook } from './handbook.ts'
import { retryImport, syncState } from './pms.ts'
import { Refused } from './refused.ts'
import { activeService, lockOrder, release } from './reservations.ts'
import { portalGuests, samples } from './seed.ts'

export type Status =
  'open' | 'promise' | 'handover' | 'approved' | 'answered' | 'booked' | 'declined' | 'expired' | 'closed'
export interface Row {
  id: string
  number: number
  pool: string
  stay_id: string
  visitor: string | null
  subject: string
  body: string
  ticks: Tick[]
  created_at: Date
  status: Status
  draft: Draft | null
  original: Draft | null
  source: 'live' | 'scripted' | 'person' | null
  version: number
  opened: number[]
  authorised: string[]
  decision: 'authorised' | 'declined' | null
  steps: Step[]
  drafting: { job: string; startedAt: string; steps: Step[]; partial: string } | null
  failed: boolean
  locked_by: string | null
  locked_at: Date | null
  waiting_since: Date | null
  manager_note: string | null
  decided_at: Date | null
  expires_at: Date | null
  guest: string
  phone: string
  notes: string
  room: string
  party: number
  arrive: string
  depart: string
}

const HOLD_HOURS = 24
const LOCK_MINUTES = 10
const IDLE_MINUTES = 30
export const REQUESTS_A_DAY = 3
/** All visitors together. Clearing cookies resets the limit above, but not this one. */
export const ALL_REQUESTS_A_DAY = 200
const pages = new Map(handbook.map((p) => [p.page, p]))

// ---------- Reading ----------

const select = (q: Q) => q`select m.*, p.name as guest, p.phone, p.notes, r.room, r.party, r.arrive, r.depart
  from messages m join reservations r on r.id = m.stay_id join profiles p on p.id = m.stay_id`

/** Sample messages are shared. A visitor's own request is visible to that visitor only, in every role. */
async function find(q: Q, id: string, visitor: string, lock = false): Promise<Row> {
  const [row] = await q<Row[]>`${select(q)}
    where m.id = ${id} and (m.visitor is null or m.visitor = ${visitor}) ${lock ? q`for update of m` : q``}`
  if (!row) throw new Refused('not_found', 'This message does not exist. It may belong to an earlier demo run.')
  return row
}
export const listMessages = (q: Q, visitor: string) =>
  q<Row[]>`${select(q)} where m.pool = 'guest' and (m.visitor is null or m.visitor = ${visitor})
    order by (m.visitor is null), m.created_at desc, m.number`

const lockedByOther = (row: Row, visitor: string) =>
  row.locked_by !== null &&
  row.locked_by !== visitor &&
  row.locked_at !== null &&
  Date.now() - row.locked_at.getTime() < LOCK_MINUTES * 60_000

async function contextOf(q: Q, row: Row): Promise<CheckContext> {
  const left = await (await activeService(q)).left(q, row.pool, row.arrive, row.depart)
  return {
    left: (sku, date) => left.get(`${sku} ${date}`),
    verified: row.pool !== 'guest' || (await syncState(q)).ok,
    opened: new Map(row.opened.flatMap((n) => (pages.has(n) ? [[n, pages.get(n)!] as const] : []))),
    authorised: row.authorised,
  }
}
export const failing = (results: CheckResult[]) => results.filter((c) => c.status !== 'pass')

export interface AiState {
  paused: boolean
  reason: string
  at: string | null
}
/** Each visitor pauses the AI for themselves, so nobody can switch the demo off for others. */
export const aiState = (q: Q, visitor: string) =>
  getSetting<AiState>(q, `ai:${visitor}`, { paused: false, reason: '', at: null })
export async function draftsLeft(q: Q) {
  return { live: env.live, left: Math.max(0, env.draftCap - (await used(q, 'drafts'))), cap: env.draftCap }
}

type RowState =
  | Exclude<Status, 'open'>
  | 'new'
  | 'drafting'
  | 'locked'
  | 'failed'
  | 'manager'
  | 'ready'
  | 'paused'
  | 'promising'
  | 'problem'
const rowState = (row: Row, results: CheckResult[], visitor: string): RowState => {
  if (row.status !== 'open') return row.status
  if (row.drafting) return 'drafting'
  if (lockedByOther(row, visitor)) return 'locked'
  if (row.failed) return 'failed'
  if (!row.draft) return 'new'
  const bad = failing(results)
  if (row.draft.escalate || bad.some((c) => c.id === 'manager')) return 'manager'
  if (!bad.length) return 'ready'
  if (bad.every((c) => c.id === 'availability' && c.status === 'ask')) return 'paused'
  return bad.every((c) => c.id === 'promises') ? 'promising' : 'problem'
}

export async function inbox(q: Q, visitor: string) {
  const rows = await listMessages(q, visitor)
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      guest: row.guest,
      subject: row.subject,
      mine: row.visitor !== null,
      state: rowState(
        row,
        row.draft && row.status === 'open' ? check(row, row.draft, await contextOf(q, row)) : [],
        visitor,
      ),
    })),
  )
}

const holdsOf = (q: Q, id: string) =>
  q<{ sku: string; date: string; qty: number; price: number; status: string }[]>`
    select sku, date, qty, price, status from holds where message_id = ${id} order by date, id`

export async function messageDetail(q: Q, id: string, visitor: string) {
  const row = await find(q, id, visitor)
  const ctx = await contextOf(q, row)
  const checks = row.draft ? check(row, row.draft, ctx) : []
  const days = (sku: string) =>
    Object.fromEntries(nights(row.arrive, row.depart).map((d) => [d, ctx.left(sku, d) ?? 0]))
  return {
    id: row.id,
    guest: row.guest,
    subject: row.subject,
    body: row.body,
    ticks: row.ticks,
    aiReads: redact(row.guest, row.body),
    stay: { room: row.room, party: row.party, arrive: row.arrive, depart: row.depart, notes: row.notes },
    conditions: conditions(row),
    state: rowState(row, checks, visitor),
    status: row.status,
    draft: row.draft,
    source: row.source,
    version: row.version,
    steps: row.drafting?.steps ?? row.steps,
    partial: row.drafting?.partial ?? '',
    checks,
    left: Object.fromEntries((row.draft?.offers ?? []).map((o) => [o.sku, days(o.sku)])),
    decision: row.decision,
    waitingSince: row.waiting_since,
    // Free text, so only its writer reads it.
    managerNote: row.manager_note && (row.locked_by === visitor ? row.manager_note : 'The outcome is recorded.'),
    decidedAt: row.decided_at,
    expiresAt: row.expires_at,
    lockedAt: lockedByOther(row, visitor) ? row.locked_at : null,
    pages: row.opened.flatMap((n) => (pages.has(n) ? [{ page: n, title: pages.get(n)!.title }] : [])),
  }
}
export type MessageDetail = Awaited<ReturnType<typeof messageDetail>>

/** What this guest could be offered on one day. Unsafe extras come with the reason. */
export async function offersFor(q: Q, id: string, visitor: string, date: string) {
  const row = await find(q, id, visitor)
  const ctx = await contextOf(q, row)
  const has = conditions(row)
  const inReply = new Set(row.draft?.offers.filter((o) => o.date === date).map((o) => o.sku))
  return catalogue
    .filter((c) => !inReply.has(c.sku))
    .map((c) => ({ sku: c.sku, left: ctx.left(c.sku, date) ?? 0, ruledOut: c.avoid.filter((a) => has.includes(a)) }))
}

export async function searchHandbook(q: Q, query: string, limit = 2): Promise<Page[]> {
  // Any word may match; ranking puts the page with the most and rarest matches first.
  return q<Page[]>`with x as (
      select nullif(replace(plainto_tsquery('english', ${query})::text, '&', '|'), '')::tsquery as query)
    select page, title, body from handbook, x where search @@ query order by ts_rank(search, query) desc, page limit ${limit}`
}

// ---------- Editing ----------

const mustBeOpen = (row: Row) => {
  if (row.status !== 'open') throw new Refused('conflict', 'This message is no longer open for editing.')
}
const mustHoldLock = (row: Row, visitor: string) => {
  if (lockedByOther(row, visitor)) throw new Refused('locked', 'Someone else is answering this message.')
}
const touch = (q: Q, id: string, visitor: string) =>
  q`update messages set locked_by = ${visitor}, locked_at = now() where id = ${id}`

export async function takeOver(db: Db, id: string, visitor: string) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    mustBeOpen(row)
    if (lockedByOther(row, visitor)) await record(tx, 'taken_over', row.number)
    await touch(tx, id, visitor)
  })
}

export async function writeByHand(db: Db, id: string, visitor: string) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    mustBeOpen(row)
    mustHoldLock(row, visitor)
    await touch(tx, id, visitor)
    if (row.draft) return
    await tx`update messages set draft = ${tx.json(emptyDraft as never)}, original = null, steps = '[]', source = 'person',
      failed = false, version = version + 1 where id = ${id}`
    await record(tx, 'manual', row.number)
  })
}

/** Keeps only sources whose sentence is still in the reply. The checks then ask for a new one. */
const tidy = (input: unknown): Draft => {
  const parsed = draftSchema.safeParse(input)
  if (!parsed.success) throw new Refused('invalid', 'The reply is not in the expected form.')
  const d = parsed.data
  return { ...d, sources: d.sources.filter((s) => claimIn(d.reply, s.claim)) }
}

export async function saveDraft(db: Db, id: string, visitor: string, version: number, input: unknown) {
  const draft = tidy(input)
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    mustBeOpen(row)
    mustHoldLock(row, visitor)
    if (!row.draft || row.drafting || row.version !== version)
      throw new Refused('conflict', 'This reply changed in another window. Reload to see it.')
    await tx`update messages set draft = ${tx.json(draft as never)} where id = ${id}`
    await touch(tx, id, visitor)
  })
}

/** Finds the handbook sentence that best supports one sentence of the reply, for a person to confirm. */
export async function findSource(db: Db, id: string, visitor: string, claim: string) {
  const words = new Set(claim.toLowerCase().match(/[a-z]{3,}|\d+/g))
  const score = (s: string) => (s.toLowerCase().match(/[a-z]{3,}|\d+/g) ?? []).filter((w) => words.has(w)).length
  // The best single sentence wins, wherever its page ranked.
  const [best] = (await searchHandbook(db, claim, 5))
    .flatMap((p) => p.body.split(/(?<=[.!?])\s+/).map((quote) => ({ page: p.page, quote, score: score(quote) })))
    .sort((a, b) => b.score - a.score)
  if (!best?.score) throw new Refused('not_found', 'Nothing in the handbook matches this sentence.')
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    mustBeOpen(row)
    mustHoldLock(row, visitor)
    if (!row.draft || !claimIn(row.draft.reply, claim))
      throw new Refused('conflict', 'That sentence is no longer in the reply.')
    const sources = [...row.draft.sources, { page: best.page, claim, quote: best.quote }].slice(-20)
    await tx`update messages set draft = ${tx.json({ ...row.draft, sources } as never)}, version = version + 1,
      opened = ${[...new Set([...row.opened, best.page])]} where id = ${id}`
  })
}

// ---------- Drafting ----------

const running = new Map<string, { controller: AbortController; visitor: string }>()
/** Resolves when no draft is being written. Tests wait on it. */
export const settled = async () => {
  while (running.size) await Bun.sleep(5)
}
export const abortDrafts = (visitor?: string) => {
  for (const r of running.values()) if (!visitor || r.visitor === visitor) r.controller.abort()
}
export const writers = { live: writeLive, scripted: writeScripted, pace: 350 }

export async function startDraft(
  db: Db,
  id: string,
  visitor: string,
  opts: { redraft: boolean; instruction?: string },
) {
  if ((await aiState(db, visitor)).paused) throw new Refused('paused', 'AI drafting is paused by the product owner.')
  const job = crypto.randomUUID()
  const row = await db.begin(async (tx) => {
    const found = await find(tx, id, visitor, true)
    mustBeOpen(found)
    mustHoldLock(found, visitor)
    if (found.drafting) throw new Refused('conflict', 'A draft is already being written.')
    await touch(tx, id, visitor)
    const drafting = { job, startedAt: new Date().toISOString(), steps: [], partial: '' }
    await tx`update messages set drafting = ${tx.json(drafting)}, failed = false where id = ${id}`
    return found
  })
  const live = env.live && (await spend(db, 'drafts', env.draftCap))
  const controller = new AbortController()
  running.set(job, { controller, visitor })
  void write(db, row, job, live, opts, controller.signal).finally(() => running.delete(job))
}

async function write(
  db: Db,
  row: Row,
  jobId: string,
  live: boolean,
  opts: { redraft: boolean; instruction?: string },
  signal: AbortSignal,
) {
  const started = performance.now()
  const mine = db`id = ${row.id} and drafting->>'job' = ${jobId}`
  const steps: Step[] = []
  let shown = 0
  const save = (partial = '') =>
    db`update messages set drafting = drafting || ${db.json({ steps, partial } as never)} where ${mine}`
  try {
    const ctx = await contextOf(db, row)
    const previous = (opts.redraft && row.draft) || undefined
    const job: Job = {
      request: row,
      messageId: row.id,
      left: ctx.left,
      search: (query) => searchHandbook(db, query),
      opened: previous ? row.opened : [],
      previous,
      problems: previous ? failing(check(row, previous, ctx)).flatMap((c) => c.problems) : [],
      instruction: opts.instruction,
      signal,
      step: async (s) => {
        steps.push(s)
        await save()
      },
      partial: (reply) => {
        // At most three writes a second; the last one is replaced by the finished draft anyway.
        if (performance.now() - shown < 330) return
        shown = performance.now()
        save(reply).catch((e) => log.error('partial draft not saved', e))
      },
    }
    const written = live ? await writers.live(job) : await writers.scripted(job, (n) => pages.get(n), writers.pace)
    signal.throwIfAborted()
    const results = check(row, written.draft, {
      ...ctx,
      opened: new Map(written.opened.map((n) => [n, pages.get(n)!])),
    })
    // Neither a complaint passed on nor a silent property system is the draft's mistake.
    const mistakes = failing(results).filter(
      (c) => !(c.id === 'manager' && written.draft.escalate) && !(c.id === 'availability' && c.status === 'ask'),
    )
    const caught = mistakes.map((c) => c.id)
    for (const c of mistakes)
      if (c.id === 'safety' || c.id === 'prices' || c.id === 'availability')
        steps.push({
          text: `Missed: ${c.title.toLowerCase()}`,
          detail: 'Caught by an independent check, not by the AI',
          no: true,
        })
    const d = written.draft as never
    const saved = await db`update messages set draft = ${db.json(d)}, original = ${db.json(d)},
      source = ${live ? 'live' : 'scripted'}, opened = ${written.opened}, authorised = '[]', decision = null,
      steps = ${db.json(steps as never)}, drafting = null, version = version + 1, locked_at = now() where ${mine} returning id`
    if (saved.length)
      await record(db, 'draft', row.number, {
        redraft: !!previous,
        source: live ? 'live' : 'scripted',
        caught,
        ms: Math.round(performance.now() - started),
      })
  } catch (error) {
    if (!signal.aborted) log.error('draft failed', error, { message: row.number })
    const lost = await db`update messages set drafting = null, failed = ${!signal.aborted} where ${mine} returning id`
    if (lost.length && !signal.aborted)
      await record(db, 'draft_failed', row.number, { source: live ? 'live' : 'scripted' })
  }
}

export async function cancelDraft(db: Db, id: string, visitor: string) {
  const row = await find(db, id, visitor)
  mustHoldLock(row, visitor)
  if (!row.drafting) return
  await db`update messages set drafting = null where id = ${id}`
  running.get(row.drafting.job)?.controller.abort()
}

// ---------- Approving, confirming, declining ----------

/** Re-runs all nine checks, then takes every place and records the reply, in one transaction. */
export async function approve(db: Db, id: string, visitor: string, input?: unknown) {
  try {
    return await db.begin(async (tx) => {
      const row = await find(tx, id, visitor, true)
      if (row.status !== 'open' && row.status !== 'expired')
        throw new Refused('conflict', 'This message has already been answered.')
      mustHoldLock(row, visitor)
      const draft = input === undefined ? row.draft : tidy(input)
      if (!draft || row.drafting) throw new Refused('conflict', 'There is no finished reply to approve.')
      if (row.pool === 'guest' && draft.offers.length && !(await syncState(tx)).ok)
        throw new Refused('unavailable', 'Approval is paused: the property system is not answering.')
      const bad = failing(check(row, draft, await contextOf(tx, row)))
      if (bad.length && bad.every((c) => c.id === 'availability'))
        throw new Refused('places', bad[0]!.problems.join(' '))
      if (bad.length) throw new Refused('conflict', `Fix this first: ${bad[0]!.problems[0]}`)
      const service = await activeService(tx)
      const lines = [...draft.offers].sort(lockOrder)
      for (const o of lines)
        if (!(await service.take(tx, id, row.pool, o)))
          throw new Refused('places', `${extras.get(o.sku)?.name} on ${longDate(o.date)} has just gone.`)
      const held = lines.length > 0
      await tx`update messages set status = ${held ? 'approved' : 'answered'}, draft = ${tx.json(draft as never)},
        decided_at = now(), locked_by = ${visitor}, locked_at = now(),
        expires_at = ${held ? tx`now() + make_interval(hours => ${HOLD_HOURS})` : null} where id = ${id}`
      if (row.pool === 'guest')
        await record(tx, 'approve', row.number, {
          author: !row.original
            ? 'person'
            : JSON.stringify(sorted(row.original)) === JSON.stringify(sorted(draft))
              ? 'ai'
              : 'edited',
          offers: lines.map(({ sku, date, qty }) => ({ sku, date, qty })),
          value: total(lines),
        })
    })
  } catch (error) {
    if (error instanceof Refused && error.code !== 'not_found') {
      const [row] = await db<{ number: number; pool: string }[]>`select number, pool from messages where id = ${id}`
      if (row?.pool === 'guest') await record(db, 'refused', row.number, { reason: error.code })
    }
    throw error
  }
}
/** Postgres reorders JSON keys, so compare the parts a person can change. */
const sorted = (d: Draft) => [d.reply, d.offers.map((o) => [o.sku, o.date, o.qty])]

export type By = 'guest' | 'staff'
async function answer(db: Db, id: string, visitor: string, by: By, stay: string | undefined, yes: boolean) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    if (stay !== undefined && row.stay_id !== stay)
      throw new Refused('not_found', 'This reply belongs to another guest.')
    const done: Status = yes ? 'booked' : 'declined'
    if (row.status === done) return // the same answer sent twice
    if (row.status !== 'approved') throw new Refused('conflict', 'This reply can no longer be answered.')
    if (row.expires_at && row.expires_at.getTime() <= Date.now())
      throw new Refused('conflict', 'This hold has ended. Nothing is booked.')
    const held = (await holdsOf(tx, id)).filter((h) => h.status === 'held')
    const value = held.reduce((sum, h) => sum + h.price, 0)
    if (yes) await tx`update holds set status = 'booked' where message_id = ${id} and status = 'held'`
    else await release(tx, id)
    await tx`update messages set status = ${done}, decided_at = now(), expires_at = null,
      locked_by = ${visitor}, locked_at = now() where id = ${id}`
    await record(tx, yes ? 'confirm' : 'decline', row.number, {
      by,
      value,
      offers: held.map(({ sku, qty, price }) => ({ sku, qty, price })),
    })
  })
}
export const confirm = (db: Db, id: string, visitor: string, by: By, stay?: string) =>
  answer(db, id, visitor, by, stay, true)
export const decline = (db: Db, id: string, visitor: string, by: By, stay?: string) =>
  answer(db, id, visitor, by, stay, false)

export async function expireHolds(db: Db) {
  const due = await db<{ id: string }[]>`select id from messages where status = 'approved' and expires_at <= now()`
  for (const { id } of due)
    await db.begin(async (tx) => {
      const [row] = await tx<{ number: number }[]>`update messages set status = 'expired', decided_at = expires_at,
        expires_at = null where id = ${id} and status = 'approved' and expires_at <= now() returning number`
      if (!row) return
      await release(tx, id)
      await record(tx, 'expire', row.number)
    })
}
/** Demo control: ends this hold's 24 hours now. */
export async function endHoldNow(db: Db, id: string, visitor: string) {
  await find(db, id, visitor)
  await db`update messages set expires_at = now() where id = ${id} and status = 'approved'`
  await expireHolds(db)
}

export async function reopen(db: Db, id: string, visitor: string, stay?: string) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    if (stay !== undefined && row.stay_id !== stay)
      throw new Refused('not_found', 'This reply belongs to another guest.')
    if (row.status === 'open') return
    if (row.status !== 'declined' && row.status !== 'expired')
      throw new Refused('conflict', 'This message is not waiting to be reopened.')
    await tx`update messages set status = 'open', decided_at = null, locked_by = ${visitor},
      locked_at = now() where id = ${id}`
    await record(tx, 'reopen', row.number)
  })
}
export async function closeMessage(db: Db, id: string, visitor: string) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    if (row.status !== 'expired' && row.status !== 'declined')
      throw new Refused('conflict', 'Only an ended hold can be closed.')
    await tx`update messages set status = 'closed' where id = ${id}`
    await record(tx, 'close', row.number)
  })
}

// ---------- Duty manager ----------

export async function askManager(db: Db, id: string, visitor: string, kind: 'promise' | 'handover') {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    mustBeOpen(row)
    mustHoldLock(row, visitor)
    if (kind === 'promise' && !(row.draft && promiseSentences(row.draft.reply).length))
      throw new Refused('conflict', 'This reply makes no promise to authorise.')
    if (row.drafting) running.get(row.drafting.job)?.controller.abort()
    await tx`update messages set status = ${kind}, waiting_since = now(), decision = null, drafting = null,
      locked_by = ${visitor}, locked_at = now() where id = ${id}`
    await record(tx, kind === 'promise' ? 'ask_promise' : 'handoff', row.number)
  })
}
export async function takeBack(db: Db, id: string, visitor: string) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    if (row.status !== 'promise') throw new Refused('conflict', 'The duty manager has already answered.')
    await tx`update messages set status = 'open', waiting_since = null where id = ${id}`
    await touch(tx, id, visitor)
  })
}
export async function decide(db: Db, id: string, visitor: string, authorise: boolean) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    const decision = authorise ? 'authorised' : 'declined'
    // A retry after a lost connection must not fail or count twice.
    if (row.status !== 'promise' && row.decision === decision) return
    if (row.status !== 'promise' || !row.draft)
      throw new Refused('conflict', 'Reservations took this back. Nothing was recorded.')
    const authorised = authorise ? promiseSentences(row.draft.reply) : []
    await tx`update messages set status = 'open', decision = ${decision}, authorised = ${tx.json(authorised)},
      waiting_since = null, decided_at = now(), locked_at = now() where id = ${id}`
    await record(tx, 'promise', row.number, { granted: authorise })
  })
}
export async function recordOutcome(db: Db, id: string, visitor: string, note: string) {
  await db.begin(async (tx) => {
    const row = await find(tx, id, visitor, true)
    if (row.status === 'closed' && row.manager_note === note) return
    if (row.status !== 'handover') throw new Refused('conflict', 'This is no longer waiting for you.')
    await tx`update messages set status = 'closed', manager_note = ${note}, decided_at = now(),
      locked_by = ${visitor}, locked_at = now() where id = ${id}`
    await record(tx, 'outcome', row.number)
  })
}
export async function managerQueue(q: Q, visitor: string) {
  const rows = (await listMessages(q, visitor)).filter((r) => r.status === 'promise' || r.status === 'handover')
  return rows
    .sort((a, b) => (a.waiting_since?.getTime() ?? 0) - (b.waiting_since?.getTime() ?? 0))
    .map((r) => ({
      id: r.id,
      kind: r.status as 'promise' | 'handover',
      guest: r.guest,
      subject: r.subject,
      phone: r.phone,
      body: r.body,
      ticks: r.ticks,
      notes: r.notes,
      room: r.room,
      arrive: r.arrive,
      depart: r.depart,
      promises: r.draft ? promiseSentences(r.draft.reply) : [],
      waitingSince: r.waiting_since,
    }))
}

// ---------- Guest ----------

const guestStatus: Record<
  Status,
  'waiting' | 'manager' | 'held' | 'answered' | 'booked' | 'declined' | 'ended' | 'closed'
> = {
  open: 'waiting',
  promise: 'waiting',
  handover: 'manager',
  approved: 'held',
  answered: 'answered',
  booked: 'booked',
  declined: 'declined',
  expired: 'ended',
  closed: 'closed',
}
export async function guestList(q: Q) {
  const rows = await q<{ id: string; name: string; room: string; party: number; arrive: string; depart: string }[]>`
    select r.id, p.name, r.room, r.party, r.arrive, r.depart from reservations r join profiles p using (id)`
  return Object.keys(portalGuests).flatMap((id) => rows.find((r) => r.id === id) ?? [])
}
/** Only this guest's stay and messages, and only fields a guest may see. */
export async function guestStay(q: Q, stay: string, visitor: string) {
  const me = (await guestList(q)).find((g) => g.id === stay)
  if (!me) throw new Refused('not_found', 'This guest does not exist.')
  const rows = (await listMessages(q, visitor)).filter((r) => r.stay_id === stay)
  const requests = await Promise.all(
    rows.map(async (r) => {
      const status = guestStatus[r.status]
      const sent = ['held', 'answered', 'booked', 'declined', 'ended'].includes(status)
      return {
        id: r.id,
        mine: r.visitor !== null,
        body: r.body,
        ticks: r.ticks,
        status,
        reply: sent ? (r.draft?.reply ?? '') : '',
        offers: sent ? (r.draft?.offers ?? []).map(({ sku, date, qty }) => ({ sku, date, qty })) : [],
        allergies: conditions(r).filter((c) => c.endsWith('allergy')),
        heldUntil: r.expires_at,
        endedAt: status === 'ended' ? r.decided_at : null,
      }
    }),
  )
  // The boxes that match the example start ticked, so the example agrees with itself.
  const shown = conditions({ body: portalGuests[stay] ?? '', notes: '', ticks: [] })
  return {
    ...me,
    example: portalGuests[stay] ?? '',
    exampleTicks: tickNames.filter((t) => shown.includes(t)),
    requests,
    left: REQUESTS_A_DAY - Math.min(REQUESTS_A_DAY, await used(q, `visitor:${visitor}`)),
  }
}
export async function sendRequest(db: Db, stay: string, visitor: string, body: string, ticks: Tick[]) {
  if (!Object.hasOwn(portalGuests, stay)) throw new Refused('not_found', 'This guest does not exist.')
  const words = body.trim()
  if (!words || words.length > 500) throw new Refused('invalid', 'Write a request of up to 500 characters.')
  const id = crypto.randomUUID()
  await db.begin(async (tx) => {
    if (!(await spend(tx, `visitor:${visitor}`, REQUESTS_A_DAY)))
      throw new Refused('limit', 'That is three requests today. You can send more after 04:00 Singapore time.')
    if (!(await spend(tx, 'requests', ALL_REQUESTS_A_DAY)))
      throw new Refused('limit', 'The demo has reached its limit for today. You can still try the staff roles.')
    // One insert at a time per run, so message numbers stay unique.
    await tx`select pg_advisory_xact_lock(4310)`
    const subject = words.length > 48 ? `${words.slice(0, 47).trimEnd()}…` : words
    const [row] = await tx<
      { number: number }[]
    >`insert into messages (id, number, run_id, stay_id, visitor, subject, body, ticks)
      select ${id}, (select coalesce(max(number), 0) + 1 from messages where pool = 'guest'), max(id), ${stay}, ${visitor},
        ${subject}, ${words}, ${tickNames.filter((t) => ticks.includes(t))}::text[] from runs returning number`
    await record(tx, 'request', row!.number)
  })
  return { id }
}

// ---------- Runs ----------

/** Starts a new run: guest text goes, sample messages open again, the old log stays under its run. */
export async function reset(db: Db, onlyIfOld = false) {
  const done = await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4311)`
    const [run] = await tx<{ id: number; started_at: Date }[]>`select id, started_at from runs order by id desc limit 1`
    if (onlyIfOld && run && demoDay(run.started_at) === demoDay()) return false
    await tx`delete from messages` // hard-delete: SPEC §4 (guest text is removed at every reset)
    await tx`update inventory set held = 0 where pool = 'guest'`
    await tx`delete from inventory where pool <> 'guest'` // hard-delete: SPEC §4 (test places)
    if (run) await tx`update runs set ended_at = now() where id = ${run.id}`
    await tx`insert into runs default values`
    for (const [i, s] of samples.entries())
      await tx`insert into messages (id, number, run_id, stay_id, subject, body)
        select ${s.id}, ${i + 1}, max(id), ${s.stay}, ${s.subject}, ${s.body} from runs`
    await tx`delete from settings where key like 'ai:%'` // hard-delete: SPEC §4 (reasons typed by visitors)
    if (run) await record(tx, 'reset')
    return true
  })
  if (done) abortDrafts()
  return done
}

export async function setPaused(db: Db, visitor: string, paused: boolean, reason = '') {
  await db.begin(async (tx) => {
    await setSetting(tx, `ai:${visitor}`, { paused, reason, at: new Date().toISOString() } satisfies AiState)
    await record(tx, paused ? 'pause' : 'resume')
  })
  // This visitor's draft stops too, so no further model call is made for them.
  if (paused) abortDrafts(visitor)
}
/** Puts sample messages that nobody is using back as they were, so the next visitor starts fresh. */
export async function restoreIdle(db: Db) {
  const idle = db`visitor is null and pool = 'guest' and drafting is null
    and locked_at < now() - make_interval(mins => ${IDLE_MINUTES})`
  for (const { id } of await db<{ id: string }[]>`select id from messages where ${idle}`)
    await db.begin(async (tx) => {
      const rows = await tx`update messages set status = 'open', draft = null, original = null, source = null,
        version = version + 1, opened = '{}', authorised = '[]', decision = null, steps = '[]', failed = false,
        locked_by = null, locked_at = null, waiting_since = null, manager_note = null, decided_at = null, expires_at = null
        where id = ${id} and ${idle} returning id`
      if (rows.length) await release(tx, id, true)
    })
}
/** Runs every 30 seconds: ends old holds, starts the new day's run at 04:00, and undoes what a visitor left behind. */
export async function tick(db: Db, pms: string) {
  await expireHolds(db)
  await reset(db, true)
  await restoreIdle(db)
  await retryImport(db, pms)
  // A draft that a restart cut off would otherwise spin for ever.
  await db`update messages set drafting = null, failed = true
    where drafting is not null and (drafting->>'startedAt')::timestamptz < now() - interval '3 minutes'`
}
