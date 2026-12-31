// Scores drafts for the seven sample messages. Exit code 1 if any fails, so it can gate a release.
// LIVE=1 scores the model and costs money. Without it, the hand-written first drafts are scored,
// and their deliberate mistakes are expected to fail.
import { compareDrafts, freshContext, problemsIn, sampleRequest } from './compare-drafts.ts'
import { connect, migrate } from './db.ts'
import { searchHandbook } from './desk.ts'
import { MODEL, writeLive } from './draft.ts'
import { env } from './env.ts'
import { samples } from './seed.ts'

const say = (line: string) => process.stdout.write(`${line}\n`)
if (!env.live) {
  const { cases, current } = compareDrafts()
  say(`Scripted first drafts (failures are deliberate): ${cases - current.failed}/${cases} passed`)
  for (const p of current.remaining) say(`  ${p.subject}: ${p.problem}`)
  process.exit(current.failed ? 1 : 0)
}
const db = connect(env.databaseUrl())
await migrate(db)
say(`Scoring ${MODEL}`)
const results = await Promise.all(
  samples.map(async (s) => {
    const request = sampleRequest(s.stay, s.body)
    let why: string[]
    try {
      const { draft } = await writeLive({
        request,
        messageId: s.id,
        left: freshContext(s.first).left,
        search: (q) => searchHandbook(db, q),
        opened: [],
        problems: [],
        signal: AbortSignal.timeout(180_000),
        step: async () => {},
        partial: () => {},
      })
      why = problemsIn(request, draft, s.escalate).flatMap((c) => c.problems)
    } catch (error) {
      why = [error instanceof Error ? error.message : 'unknown error']
    }
    return {
      failed: why.length > 0,
      line: `${why.length ? 'FAIL' : 'ok  '} ${s.subject}${why.map((w) => `\n       ${w}`).join('')}`,
    }
  }),
)
for (const r of results) say(r.line)
const failed = results.filter((r) => r.failed).length
await db.end()
say(`${samples.length - failed}/${samples.length} passed`)
process.exit(failed ? 1 : 0)
