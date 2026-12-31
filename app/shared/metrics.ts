// Every figure on the Activity and Revenue pages. Derived from the stored log only.
import { linePrice } from './catalogue.ts'
import type { CheckId } from './checks.ts'

export interface MetricEvent {
  type: string
  message: number | null
  data: Record<string, unknown>
}
interface Line {
  sku: string
  qty: number
}
export const MINUTES_BY_HAND = 8
export const MINUTES_WITH_DRAFT = 5

/** `events` oldest first, from one run. */
export function metrics(events: MetricEvent[]) {
  const drafts = events.filter((e) => e.type === 'draft')
  const first = drafts.filter((e) => !e.data.redraft)
  const caughtIn = (e: MetricEvent) => (e.data.caught as CheckId[]) ?? []
  const withProblem = first.filter((e) => caughtIn(e).length)
  const fixed = withProblem.filter((e) => {
    const next = drafts.find((d) => d.message === e.message && d.data.redraft && events.indexOf(d) > events.indexOf(e))
    return next && !caughtIn(next).length
  })
  const approvals = events.filter((e) => e.type === 'approve')
  const caught: Partial<Record<CheckId, number>> = {}
  for (const e of drafts) for (const id of caughtIn(e)) caught[id] = (caught[id] ?? 0) + 1

  const linesOf = (e: MetricEvent) => (e.data.offers as Line[]) ?? []
  const confirmed = events.filter((e) => e.type === 'confirm')
  const items = new Map<string, { bookings: number; revenue: number }>()
  for (const o of confirmed.flatMap(linesOf)) {
    const row = items.get(o.sku) ?? { bookings: 0, revenue: 0 }
    items.set(o.sku, { bookings: row.bookings + 1, revenue: row.revenue + linePrice(o) })
  }
  const sum = (list: MetricEvent[]) => list.reduce((n, e) => n + Number(e.data.value ?? 0), 0)
  // An approval is still on hold when nothing has ended it since.
  const onHold = approvals.filter(
    (e) =>
      linesOf(e).length > 0 &&
      !events.some(
        (x) =>
          x.message === e.message &&
          ['confirm', 'decline', 'expire'].includes(x.type) &&
          events.indexOf(x) > events.indexOf(e),
      ),
  )
  const offered = approvals.flatMap(linesOf).length
  const booked = confirmed.flatMap(linesOf).length
  const withAi = approvals.filter((e) => e.data.author !== 'person').length
  return {
    firstDrafts: first.length,
    withProblem: withProblem.length,
    fixedByAi: fixed.length,
    approved: approvals.length,
    unedited: approvals.filter((e) => e.data.author === 'ai').length,
    edited: approvals.filter((e) => e.data.author === 'edited').length,
    approvedValue: sum(approvals),
    caught,
    revenue: sum(confirmed),
    onHold: sum(onHold),
    offered,
    booked,
    conversion: offered ? Math.round((booked / offered) * 100) : null,
    items: [...items].map(([sku, x]) => ({ sku, ...x })),
    repliesWithAi: withAi,
    minutesSaved: withAi * (MINUTES_BY_HAND - MINUTES_WITH_DRAFT),
  }
}
