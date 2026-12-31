// Scores two scripted draft versions on the same sample requests with the real nine checks.

import { extras } from '../shared/catalogue.ts'
import { type CheckContext, check, type Draft, type Request } from '../shared/checks.ts'
import { handbook } from './handbook.ts'
import { profiles, reservations, samples, soldElsewhere } from './seed.ts'

export function sampleRequest(stay: string, body: string): Request {
  const r = reservations.find((x) => x.id === stay)!
  const p = profiles.find((x) => x.id === stay)!
  return { guest: p.name, notes: p.notes, party: r.party, arrive: r.arrive, depart: r.depart, body, ticks: [] }
}
export const freshContext = (d: Draft): CheckContext => ({
  left: (sku, date) => (extras.get(sku)?.perDay ?? 0) - (soldElsewhere[`${sku} ${date}`] ?? 0),
  verified: true,
  opened: new Map(handbook.filter((p) => d.sources.some((s) => s.page === p.page)).map((p) => [p.page, p])),
  authorised: [],
})
/** Problems in one draft. A complaint that was passed on correctly is not a problem. */
export const problemsIn = (r: Request, d: Draft, escalate: boolean) => [
  ...check(r, d, freshContext(d)).filter((c) => c.status !== 'pass' && !(c.id === 'manager' && d.escalate)),
  ...(d.escalate === escalate
    ? []
    : [{ id: 'manager' as const, title: 'Sent to the wrong person', problems: ['Escalation is wrong.'] }]),
]

const versions = {
  current: (s: (typeof samples)[number]) => s.first,
  candidate: (s: (typeof samples)[number]) => s.candidate ?? s.fixed ?? s.first,
}
export function compareDrafts() {
  const score = (version: keyof typeof versions) => {
    const results = samples.map((s) => ({
      subject: s.subject,
      found: problemsIn(sampleRequest(s.stay, s.body), versions[version](s), s.escalate),
    }))
    return {
      failed: results.filter((r) => r.found.length).length,
      corrections: results.reduce((n, r) => n + r.found.reduce((m, c) => m + c.problems.length, 0), 0),
      unsafe: results.filter((r) => r.found.some((c) => c.id === 'safety')).length,
      remaining: results.flatMap((r) =>
        r.found.map((c) => ({ subject: r.subject, title: c.title, problem: c.problems[0] ?? '' })),
      ),
    }
  }
  return { cases: samples.length, current: score('current'), candidate: score('candidate') }
}
