import { initTRPC, TRPCError } from '@trpc/server'
import { z } from 'zod'
import { tickNames } from '../shared/catalogue.ts'
import { metrics } from '../shared/metrics.ts'
import { compareDrafts } from './compare-drafts.ts'
import type { Db, LogEvent } from './db.ts'
import { getSetting } from './db.ts'
import * as desk from './desk.ts'
import { log } from './env.ts'
import { handbook } from './handbook.ts'
import { failNextInventoryCall, importAll, syncState } from './pms.ts'
import { raceTest } from './race.ts'
import { Refused } from './refused.ts'
import { compare, providerState, switchProvider } from './reservations.ts'

export type Role = 'guest' | 'associate' | 'manager' | 'owner'
export interface Ctx {
  db: Db
  url: string
  pms: string
  visitor: string
  role: Role | null
}

const t = initTRPC.context<Ctx>().create({
  errorFormatter: ({ shape, error }) => ({
    ...shape,
    message:
      error.cause instanceof Refused || error.code !== 'INTERNAL_SERVER_ERROR'
        ? shape.message
        : 'Something went wrong. Try again.',
    data: { code: shape.data.code, reason: error.cause instanceof Refused ? error.cause.code : null },
  }),
})
const codes = {
  not_found: 'NOT_FOUND',
  invalid: 'BAD_REQUEST',
  conflict: 'CONFLICT',
  places: 'CONFLICT',
  locked: 'CONFLICT',
  limit: 'TOO_MANY_REQUESTS',
  paused: 'PRECONDITION_FAILED',
  unavailable: 'PRECONDITION_FAILED',
} as const
const base = t.procedure.use(async ({ next, path }) => {
  const result = await next()
  if (result.ok) return result
  const { cause, code } = result.error
  if (cause instanceof Refused) throw new TRPCError({ code: codes[cause.code], message: cause.message, cause })
  if (code === 'INTERNAL_SERVER_ERROR') log.error('request failed', cause ?? result.error, { path })
  return result
})
// Roles carry no password in this demo (SPEC §2). The server still keeps each role to its own procedures.
const as = (role: Role) =>
  base.use(({ ctx, next }) => {
    if (ctx.role !== role) throw new TRPCError({ code: 'FORBIDDEN', message: 'This role cannot do that.' })
    return next()
  })
const guest = as('guest')
const associate = as('associate')
const manager = as('manager')
const owner = as('owner')

const id = z.object({ id: z.string().max(80) })
const stay = z.object({ stay: z.string().max(40) })

const events = async (db: Db) =>
  db<LogEvent[]>`select id, at, type, message, data from events where run_id = (select max(id) from runs) order by id`

export const router = t.router({
  status: base.query(async ({ ctx }) => ({ ai: await desk.aiState(ctx.db), drafts: await desk.draftsLeft(ctx.db) })),

  guest: t.router({
    list: guest.query(({ ctx }) => desk.guestList(ctx.db)),
    stay: guest.input(stay).query(({ ctx, input }) => desk.guestStay(ctx.db, input.stay, ctx.visitor)),
    send: guest
      .input(stay.extend({ body: z.string().max(500), ticks: z.array(z.enum(tickNames)).max(tickNames.length) }))
      .mutation(({ ctx, input }) => desk.sendRequest(ctx.db, input.stay, ctx.visitor, input.body, input.ticks)),
    confirm: guest
      .input(stay.extend(id.shape))
      .mutation(({ ctx, input }) => desk.confirm(ctx.db, input.id, ctx.visitor, 'guest', input.stay)),
    decline: guest
      .input(stay.extend(id.shape))
      .mutation(({ ctx, input }) => desk.decline(ctx.db, input.id, ctx.visitor, 'guest', input.stay)),
    askAgain: guest
      .input(stay.extend(id.shape))
      .mutation(({ ctx, input }) => desk.reopen(ctx.db, input.id, ctx.visitor, input.stay)),
  }),

  desk: t.router({
    inbox: associate.query(({ ctx }) => desk.inbox(ctx.db, ctx.visitor)),
    message: associate.input(id).query(({ ctx, input }) => desk.messageDetail(ctx.db, input.id, ctx.visitor)),
    offers: associate
      .input(id.extend({ date: z.iso.date() }))
      .query(({ ctx, input }) => desk.offersFor(ctx.db, input.id, ctx.visitor, input.date)),
    page: associate.input(z.object({ page: z.number().int() })).query(({ input }) => {
      const page = handbook.find((p) => p.page === input.page)
      if (!page) throw new TRPCError({ code: 'NOT_FOUND', message: 'This handbook page does not exist.' })
      return page
    }),
    draft: associate
      .input(id.extend({ redraft: z.boolean(), instruction: z.string().max(200).optional() }))
      .mutation(({ ctx, input }) => desk.startDraft(ctx.db, input.id, ctx.visitor, input)),
    cancelDraft: associate.input(id).mutation(({ ctx, input }) => desk.cancelDraft(ctx.db, input.id, ctx.visitor)),
    writeByHand: associate.input(id).mutation(({ ctx, input }) => desk.writeByHand(ctx.db, input.id, ctx.visitor)),
    takeOver: associate.input(id).mutation(({ ctx, input }) => desk.takeOver(ctx.db, input.id, ctx.visitor)),
    save: associate
      .input(id.extend({ version: z.number().int(), draft: z.unknown() }))
      .mutation(({ ctx, input }) => desk.saveDraft(ctx.db, input.id, ctx.visitor, input.version, input.draft)),
    findSource: associate
      .input(id.extend({ claim: z.string().min(1).max(600) }))
      .mutation(({ ctx, input }) => desk.findSource(ctx.db, input.id, ctx.visitor, input.claim)),
    approve: associate
      .input(id.extend({ draft: z.unknown().optional() }))
      .mutation(({ ctx, input }) => desk.approve(ctx.db, input.id, ctx.visitor, input.draft)),
    askPromise: associate
      .input(id)
      .mutation(({ ctx, input }) => desk.askManager(ctx.db, input.id, ctx.visitor, 'promise')),
    handOver: associate
      .input(id)
      .mutation(({ ctx, input }) => desk.askManager(ctx.db, input.id, ctx.visitor, 'handover')),
    takeBack: associate.input(id).mutation(({ ctx, input }) => desk.takeBack(ctx.db, input.id, ctx.visitor)),
    confirm: associate.input(id).mutation(({ ctx, input }) => desk.confirm(ctx.db, input.id, ctx.visitor, 'staff')),
    decline: associate.input(id).mutation(({ ctx, input }) => desk.decline(ctx.db, input.id, ctx.visitor, 'staff')),
    endHold: associate.input(id).mutation(({ ctx, input }) => desk.endHoldNow(ctx.db, input.id, ctx.visitor)),
    reopen: associate.input(id).mutation(({ ctx, input }) => desk.reopen(ctx.db, input.id, ctx.visitor)),
    close: associate.input(id).mutation(({ ctx, input }) => desk.closeMessage(ctx.db, input.id, ctx.visitor)),
  }),

  manager: t.router({
    queue: manager.query(({ ctx }) => desk.managerQueue(ctx.db, ctx.visitor)),
    decide: manager
      .input(id.extend({ authorise: z.boolean() }))
      .mutation(({ ctx, input }) => desk.decide(ctx.db, input.id, ctx.visitor, input.authorise)),
    outcome: manager
      .input(id.extend({ note: z.string().trim().min(1).max(500) }))
      .mutation(({ ctx, input }) => desk.recordOutcome(ctx.db, input.id, ctx.visitor, input.note)),
  }),

  owner: t.router({
    activity: owner.query(async ({ ctx }) => {
      const list = await events(ctx.db)
      const [runs] = await ctx.db<{ n: number }[]>`select count(*)::int as n from runs where ended_at is not null`
      return {
        // A new run starts with its own reset line; that alone is not activity.
        empty: list.every((e) => e.type === 'reset' || e.type.startsWith('sync')),
        metrics: metrics(list),
        log: list.toReversed().slice(0, 100),
        archivedRuns: runs?.n ?? 0,
        sync: await syncState(ctx.db),
      }
    }),
    evaluation: owner.query(() => compareDrafts()),
    pause: owner
      .input(z.object({ reason: z.string().trim().min(1).max(120) }))
      .mutation(({ ctx, input }) => desk.setPaused(ctx.db, true, input.reason)),
    resume: owner.mutation(({ ctx }) => desk.setPaused(ctx.db, false)),
    reset: owner.mutation(({ ctx }) => desk.reset(ctx.db)),
    sync: owner.query(({ ctx }) => syncState(ctx.db)),
    importNow: owner.mutation(({ ctx }) => importAll(ctx.db, ctx.pms)),
    simulateTimeout: owner.mutation(async ({ ctx }) => {
      failNextInventoryCall()
      await importAll(ctx.db, ctx.pms).catch((e) => {
        if (!(e instanceof Refused)) throw e
      })
      return syncState(ctx.db)
    }),
    service: owner.query(({ ctx }) => providerState(ctx.db)),
    compare: owner.input(z.object({ fault: z.boolean() })).mutation(({ ctx, input }) => compare(ctx.db, input.fault)),
    switchService: owner
      .input(z.object({ to: z.enum(['legacy', 'internal']) }))
      .mutation(({ ctx, input }) => switchProvider(ctx.db, input.to)),
    race: owner.mutation(({ ctx }) => raceTest(ctx.db, ctx.url)),
    raceUntil: owner.query(({ ctx }) => getSetting<{ until: string } | null>(ctx.db, 'race', null)),
  }),
})
export type AppRouter = typeof router
