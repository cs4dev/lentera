import { type ReactNode, useEffect, useState } from 'react'
import { extras, longDate } from '../shared/catalogue.ts'
import type { CheckId } from '../shared/checks.ts'
import { MINUTES_BY_HAND, MINUTES_WITH_DRAFT } from '../shared/metrics.ts'
import { api, count, money, reasonOf, time, useAct, useLoad, when } from './api.ts'
import { NotFound } from './main.tsx'
import { Button, Dialog, Link, Loading, Note, Notice, Panel, Problem, TopBar } from './ui.tsx'

const Page = ({
  title,
  about,
  children,
  narrow,
  back = true,
}: {
  title: string
  about?: ReactNode
  children: ReactNode
  narrow?: boolean
  back?: boolean
}) => (
  <main className={`mx-auto space-y-5 p-5 md:p-6 ${narrow ? 'max-w-2xl' : 'max-w-5xl'}`}>
    {back && <Link to="/owner">Back to activity</Link>}
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {about && <p className="mt-1 text-muted-foreground-2">{about}</p>}
    </div>
    {children}
  </main>
)
const Facts = ({ items }: { items: [string, string | number, boolean?][] }) => (
  <dl className="grid grid-cols-2 overflow-hidden rounded-xl border border-layer-line bg-layer-line shadow-2xs [gap:1px] sm:grid-cols-4">
    {items.map(([label, value, bad]) => (
      <div
        key={label}
        className={`flex flex-col justify-between px-4 py-3.5 last:grow ${bad ? 'bg-[#ffede6] text-[#912c21]' : 'bg-layer'}`}
      >
        <dt className={`text-[13px] ${bad ? '' : 'text-muted-foreground-2'}`}>{label}</dt>
        <dd className="mt-1 text-[28px] leading-tight font-semibold tabular-nums">{value}</dd>
      </div>
    ))}
  </dl>
)
const Table = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
  <div className="-mx-4 overflow-x-auto">
    <table className="w-full text-left">
      <thead>
        <tr className="bg-background text-[13px] text-muted-foreground-2">
          {head.map((h) => (
            <th key={h} scope="col" className="px-4 py-2.5 font-medium">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-t border-layer-line">
            {r.map((cell, j) => (
              <td key={j} className="px-4 py-2.5">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

export function Owner({ page }: { page?: string }) {
  const pages: Record<string, () => ReactNode> = {
    '': Activity,
    revenue: Revenue,
    drafts: Drafts,
    property: Property,
    service: Service,
    race: Race,
  }
  const Shown = Object.hasOwn(pages, page ?? '') ? pages[page ?? ''] : undefined
  if (!Shown) return <NotFound />
  return (
    <div className="min-h-dvh">
      <TopBar />
      <Shown />
    </div>
  )
}

type ActivityData = Awaited<ReturnType<typeof api.owner.activity.query>>
const caughtNames: Record<CheckId, string> = {
  safety: 'Unsafe for the guest',
  promises: 'Unapproved promise',
  availability: 'No places left',
  sources: 'Source not found',
  prices: 'Reply does not match offers',
  dates: 'Wrong date',
  catalogue: 'Offer not valid',
  evidence: 'Need not in the message',
  manager: 'Sent to the wrong person',
}
function sentence(e: ActivityData['log'][number]): string {
  const d = e.data as Record<string, unknown>
  const caught = ((d.caught as CheckId[]) ?? []).map((c) => caughtNames[c].toLowerCase()).join(', ')
  switch (e.type) {
    case 'request':
      return 'Guest sent a request'
    case 'draft':
      return `${d.redraft ? 'Redraft' : 'Draft'} (${d.source === 'live' ? 'live' : 'scripted'}), ${caught ? `caught: ${caught}` : 'nothing caught'}`
    case 'draft_failed':
      return 'Draft failed'
    case 'manual':
      return 'Reply started by hand'
    case 'taken_over':
      return 'Taken over by a colleague'
    case 'approve':
      return `Approved, ${money(Number(d.value))}. ${{ ai: 'Draft unedited', edited: 'Draft edited by staff', person: 'Written by hand' }[String(d.author)]}`
    case 'refused':
      return `Approval refused: ${{ places: 'places gone', locked: 'someone else is answering', unavailable: 'property system not answering' }[String(d.reason)] ?? 'a check failed or it was already answered'}`
    case 'confirm':
      return `Booked, ${money(Number(d.value))}. Confirmed ${d.by === 'staff' ? 'by phone' : 'by the guest'}`
    case 'decline':
      return `Declined ${d.by === 'staff' ? 'by phone' : 'by the guest'}. Places released`
    case 'expire':
      return 'Hold ended after 24 hours. Places released'
    case 'reopen':
      return 'Opened again'
    case 'close':
      return 'Closed without booking'
    case 'handoff':
      return 'Handed to duty manager'
    case 'outcome':
      return 'Duty manager recorded the outcome'
    case 'ask_promise':
      return 'Duty manager asked to authorise a promise'
    case 'promise':
      return `Promise ${d.granted ? 'authorised' : 'declined'} by duty manager`
    case 'pause':
      return 'AI drafting paused'
    case 'resume':
      return 'AI drafting resumed'
    case 'reset':
      return 'Demo reset. A new run started'
    case 'race':
      return `Concurrency test: ${d.sent} approvals, ${d.held} held, ${d.refused} refused`
    case 'race_failed':
      return 'Concurrency test did not finish'
    case 'sync_failed':
      return 'Property system import failed. New holds paused'
    case 'sync_ok':
      return `Property system import complete. ${d.changed} changed`
    case 'compare':
      return `Reservation services compared: ${d.matched} of ${d.total} matched`
    case 'switch':
      return `Reservation service switched to ${d.to}. ${d.holds} holds and ${d.bookings} bookings kept`
  }
}

function Activity() {
  const { data, error } = useLoad(['activity'], () => api.owner.activity.query(), 4000)
  const status = useLoad(['status'], () => api.status.query(), 4000).data
  const [asking, setAsking] = useState<'pause' | 'reset'>()
  const [reason, setReason] = useState('')
  const act = useAct(
    (run: () => Promise<unknown>) => run(),
    () => setAsking(undefined),
  )
  if (!data || !status)
    return (
      <Page title="How the AI is doing" back={false}>
        <Loading error={error} />
      </Page>
    )
  const m = data.metrics
  const caught = Object.entries(m.caught) as [CheckId, number][]
  const most = Math.max(1, ...caught.map(([, n]) => n))
  const { ai, drafts } = status
  return (
    <Page title="How the AI is doing" back={false}>
      <div className="flex flex-wrap gap-2">
        {ai.paused ? (
          <Button look="main" busy={act.isPending} onClick={() => act.mutate(() => api.owner.resume.mutate())}>
            Resume AI drafting
          </Button>
        ) : (
          <Button look="main" onClick={() => setAsking('pause')}>
            Pause AI drafting
          </Button>
        )}
        <Button onClick={() => setAsking('reset')}>Reset the demo</Button>
      </div>
      {!asking && <Problem error={act.error} />}
      {ai.paused && (
        <Notice tone="ask" title={`AI drafting has been paused since ${ai.at ? when(ai.at) : 'earlier'}`}>
          Reason: {ai.reason}. Associates are writing replies by hand.
        </Notice>
      )}
      {!data.sync.ok && (
        <Notice tone="bad" title="The property system is not answering">
          New holds are paused.{' '}
          <Link to="/owner/property" className="font-semibold underline">
            Review and retry
          </Link>
        </Notice>
      )}
      <nav aria-label="Product reports" className="flex flex-wrap gap-x-5 gap-y-1">
        <Link to="/owner/revenue">Bookings and revenue</Link>
        <Link to="/owner/drafts">Compare AI drafts</Link>
        <Link to="/owner/property">Property system{data.sync.ok ? '' : ' (1 alert)'}</Link>
        <Link to="/owner/service">Reservation service</Link>
        <Link to="/owner/race">Concurrency test</Link>
      </nav>
      {data.empty ? (
        <p className="text-base">Nothing yet. Figures appear once an associate asks for the first draft.</p>
      ) : (
        <>
          <Facts
            items={[
              ['Live drafts left today', drafts.live ? `${drafts.left} of ${drafts.cap}` : 'Off'],
              ['First drafts', m.firstDrafts],
              ['First drafts with a problem', m.withProblem, m.withProblem > 0],
              ['Fixed by the AI when told', `${m.fixedByAi} of ${m.withProblem}`],
              ['Replies approved', m.approved],
              ['Drafts approved unedited', m.unedited],
              ['Drafts edited by staff', m.edited],
              ['Extras approved', money(m.approvedValue)],
            ]}
          />
          <Panel title="What the checks caught in drafts">
            {caught.length === 0 && <p>Nothing caught yet.</p>}
            <ul className="space-y-2">
              {caught
                .sort((a, b) => b[1] - a[1])
                .map(([id, n]) => (
                  <li key={id} className="grid grid-cols-[minmax(120px,220px)_1fr_24px] items-center gap-3">
                    {caughtNames[id]}
                    <progress
                      max={most}
                      value={n}
                      aria-label={caughtNames[id]}
                      className={`h-2 w-full appearance-none overflow-hidden rounded-xs [&::-moz-progress-bar]:bg-current [&::-webkit-progress-bar]:bg-surface [&::-webkit-progress-value]:bg-current ${id === 'safety' ? 'text-[#b24935]' : 'text-primary'}`}
                    />
                    <span className="tabular-nums">{n}</span>
                  </li>
                ))}
            </ul>
          </Panel>
          <Panel title="Log">
            <Table
              head={['Time', 'Message', 'Event']}
              rows={data.log.map((e) => [time(e.at), e.message ? `Message ${e.message}` : '', sentence(e)])}
            />
          </Panel>
        </>
      )}
      <Note>
        The log never holds guest names, messages or contact details. {count(data.archivedRuns, 'earlier run')}{' '}
        archived.
      </Note>
      {asking === 'pause' && (
        <Dialog title="Pause AI drafting?" onClose={() => setAsking(undefined)}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              act.mutate(() => api.owner.pause.mutate({ reason }))
            }}
          >
            <p>
              Associates can still write replies by hand, and the checks keep running. This affects everyone using the
              demo, until someone resumes it or it resets at 04:00 Singapore time.
            </p>
            <label className="block font-medium">
              Reason, shown to associates
              <input
                required
                maxLength={120}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="mt-1.5 block min-h-11 w-full rounded-lg border border-line-3 px-3.5 font-normal"
              />
            </label>
            <Problem error={act.error} />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setAsking(undefined)}>Cancel</Button>
              <Button look="stop" type="submit" busy={act.isPending} disabled={!reason.trim()}>
                Pause drafting
              </Button>
            </div>
          </form>
        </Dialog>
      )}
      {asking === 'reset' && (
        <Dialog title="Reset the demo?" onClose={() => setAsking(undefined)}>
          <p>
            All seven sample messages open again, guest requests are deleted and held places are released. The current
            log is archived, not deleted. Anyone using the demo now loses their open reply.
          </p>
          <div className="mt-5 space-y-3">
            <Problem error={act.error} />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setAsking(undefined)}>Cancel</Button>
              <Button look="stop" busy={act.isPending} onClick={() => act.mutate(() => api.owner.reset.mutate())}>
                Reset the demo
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </Page>
  )
}

function Revenue() {
  const { data, error } = useLoad(['activity'], () => api.owner.activity.query(), 5000)
  const m = data?.metrics
  return (
    <Page
      title="Bookings and revenue"
      about="Counted from this demo run's log. Fictional guests, so no real sales. US dollars."
    >
      {!m && <Loading error={error} />}
      {m && (
        <>
          <Facts
            items={[
              ['Confirmed extras', money(m.revenue)],
              ['Offers booked', `${m.booked} of ${m.offered}`],
              ['Conversion', m.conversion === null ? 'No offers yet' : `${m.conversion}%`],
              ['Still on hold, not revenue', money(m.onHold)],
            ]}
          />
          <Panel title="Confirmed bookings">
            {m.items.length ? (
              <Table
                head={['Extra', 'Bookings', 'Revenue']}
                rows={m.items.map((i) => [extras.get(i.sku)?.name, i.bookings, money(i.revenue)])}
              />
            ) : (
              <p>No guest has confirmed yet in this run.</p>
            )}
          </Panel>
          <Panel title={`Estimated staff time saved: ${count(m.minutesSaved, 'minute')}`}>
            <p>
              {count(m.repliesWithAi, 'reply', 'replies')} started from a draft × {MINUTES_BY_HAND - MINUTES_WITH_DRAFT}{' '}
              minutes. This assumes {MINUTES_BY_HAND} minutes by hand and {MINUTES_WITH_DRAFT} with a draft. It is an
              assumption: no staff time was measured.
            </p>
          </Panel>
          <Panel title="Illustration: a busier week">
            <p className="mb-3 text-muted-foreground-2">
              Made-up figures that show how the page reads with more bookings. They are not counted above.
            </p>
            <Table
              head={['Extra', 'Bookings', 'Revenue']}
              rows={[
                ['Herbal compress for two', 2, '$580'],
                ['Plant-based garden dinner', 1, '$150'],
                ['Airport car transfer', 2, '$120'],
                ['Mangrove planting morning', 1, '$80'],
              ]}
            />
            <p className="mt-3">6 of 10 offers booked, 60% conversion, $930 confirmed.</p>
          </Panel>
        </>
      )}
    </Page>
  )
}

function Drafts() {
  const { data, error } = useLoad(['evaluation'], () => api.owner.evaluation.query())
  const row = (name: string, v: NonNullable<typeof data>['current'], cases: number) => [
    name,
    `${v.failed} of ${cases} (${Math.round((v.failed / cases) * 100)}%)`,
    v.corrections,
    v.unsafe,
  ]
  return (
    <Page
      title="Compare AI drafts"
      about="Two scripted draft versions, scored now by the real nine checks on the same sample messages. No live model was scored."
    >
      {!data && <Loading error={error} />}
      {data && (
        <>
          <Panel title={`Same ${data.cases} messages, two versions`}>
            <Table
              head={['Draft version', 'Drafts with a failed check', 'Corrections needed', 'Unsafe offers']}
              rows={[row('Current', data.current, data.cases), row('Candidate', data.candidate, data.cases)]}
            />
          </Panel>
          {data.candidate.failed > 0 ? (
            <Notice tone="bad" title="Candidate is not ready to release">
              <ul className="space-y-1">
                {data.candidate.remaining.map((r) => (
                  <li key={r.subject + r.title}>
                    {r.subject}: {r.problem}
                  </li>
                ))}
              </ul>
              <p className="mt-2">
                This allergy is recorded only in the stay profile, not in the message. The server blocks the offer
                either way.
              </p>
            </Notice>
          ) : (
            <Notice tone="ok" title="Candidate passed every check" />
          )}
          <Panel title="What the current version gets wrong">
            <Table head={['Message', 'Problem']} rows={data.current.remaining.map((r) => [r.subject, r.problem])} />
          </Panel>
        </>
      )}
    </Page>
  )
}

function Property() {
  const { data, error } = useLoad(['sync'], () => api.owner.sync.query(), 5000)
  const retry = useAct(() => api.owner.importNow.mutate())
  const fail = useAct(() => api.owner.simulateTimeout.mutate())
  const busy = retry.isPending || fail.isPending
  const c = data?.counts
  return (
    <Page
      narrow
      title="Property system"
      about={data?.lastOk && `Simulated connection. Last complete import at ${when(data.lastOk)}, Singapore time.`}
    >
      {!data && <Loading error={error} />}
      {data && !data.ok && (
        <>
          <Notice tone="bad" title={`Inventory update failed${data.failedAt ? ` at ${when(data.failedAt)}` : ''}`}>
            The property system timed out. The last good reservations, guest profiles and places are kept. New holds are
            paused until availability is verified.
          </Notice>
          <Button look="main" busy={busy} onClick={() => retry.mutate()}>
            {retry.isPending ? 'Importing…' : 'Retry the import'}
          </Button>
        </>
      )}
      {data?.ok && c && (
        <>
          <Notice tone="ok" title="Availability is current">
            {c.reservations} reservations and {c.profiles} guest profiles matched. Of {c.inventory} inventory records,{' '}
            {c.added} added, {c.changed} changed and {c.inventory - c.added - c.changed} unchanged. No duplicates were
            created.
          </Notice>
          <div className="flex flex-wrap gap-2">
            <Button busy={busy} onClick={() => retry.mutate()}>
              Import again
            </Button>
            <Button busy={busy} onClick={() => fail.mutate()}>
              {fail.isPending ? 'Waiting for the timeout…' : 'Demo: make the next import time out'}
            </Button>
          </div>
          <Note>A failed import pauses new holds for everyone using the demo, until someone retries.</Note>
        </>
      )}
      <Problem error={retry.error ?? fail.error} />
    </Page>
  )
}

function Service() {
  const { data, error } = useLoad(['service'], () => api.owner.service.query())
  const compare = useAct((fault: boolean) => api.owner.compare.mutate({ fault }))
  const change = useAct((to: 'legacy' | 'internal') => api.owner.switchService.mutate({ to }))
  const busy = compare.isPending || change.isPending
  if (!data)
    return (
      <Page narrow title="Reservation service">
        <Loading error={error} />
      </Page>
    )
  const r = data.compare
  const blocked = r && r.matched < r.total
  if (data.active === 'internal')
    return (
      <Page narrow title="Internal service active" about="Simulation. New holds go through the internal service.">
        <Panel title={`${count(data.reservations, 'reservation')} verified`}>
          <p>
            {count(data.holds, 'hold')} and {count(data.bookings, 'booking')} are in place, as before the switch. The
            change is recorded in the activity log.
          </p>
        </Panel>
        <Problem error={change.error} />
        <Button busy={busy} onClick={() => change.mutate('legacy')}>
          Restore legacy provider
        </Button>
      </Page>
    )
  return (
    <Page narrow title="Reservation service" about="Simulation. Legacy provider active.">
      {!r && (
        <Panel title="Not compared yet">
          <p>Runs 12 sample cases through both services and undoes them. Guest bookings are not touched.</p>
        </Panel>
      )}
      {r && !blocked && (
        <Panel title={`${r.matched} of ${r.total} sample cases matched`}>
          <p>
            Both services gave the same free places, prices and answers. Replaying a request created no duplicate holds.
            Run at {when(r.at)}.
          </p>
        </Panel>
      )}
      {blocked && (
        <Notice tone="bad" title={`${r.matched} of ${r.total} sample cases matched. Switch blocked.`}>
          {r.mismatch &&
            `${extras.get(r.mismatch.sku)?.name} on ${longDate(r.mismatch.date)}: the legacy service shows ${r.mismatch.legacy} places, the internal service shows ${r.mismatch.internal}. `}
          Nothing has changed for guests or staff.
        </Notice>
      )}
      <p>
        Only the internal service handles new holds after the switch. Existing holds and bookings stay in place, and you
        can go back.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button look="main" busy={busy} disabled={!r || !!blocked} onClick={() => change.mutate('internal')}>
          Switch demo to internal service
        </Button>
        <Button busy={busy} onClick={() => compare.mutate(false)}>
          {compare.isPending ? 'Comparing…' : r ? 'Run the comparison again' : 'Run the comparison'}
        </Button>
        {!blocked && (
          <Button busy={busy} onClick={() => compare.mutate(true)}>
            Demo: make one case differ
          </Button>
        )}
      </div>
      <Problem error={compare.error ?? change.error} />
    </Page>
  )
}

function Race() {
  const run = useAct(() => api.owner.race.mutate())
  const until = useLoad(['race'], () => api.owner.raceUntil.query(), 5000).data?.until
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const wait = until ? Math.min(60, Math.max(0, Math.ceil((new Date(until).getTime() - now) / 1000))) : 0
  const r = run.data
  const start = (
    <Button look="main" busy={run.isPending} disabled={wait > 0} onClick={() => run.mutate()}>
      {wait > 0 ? `Run again in ${wait} seconds` : run.isError ? 'Try again' : r ? 'Run again' : 'Run the test'}
    </Button>
  )
  return (
    <Page
      narrow
      title="One place, 100 approvals at once"
      about="Test slot: Herbal compress for two, 1 place. Separate from guest bookings."
    >
      {run.isPending && (
        <Panel title="Sending 100 approvals">
          <p role="status">Usually a few seconds. Other visitors wait until this run ends.</p>
        </Panel>
      )}
      {!run.isPending && !r && !run.isError && (
        <Panel>
          <p>Sends 100 real approvals for the last place, through the same code the inbox uses.</p>
        </Panel>
      )}
      {!run.isPending && r && (
        <>
          <Notice
            tone={r.passed ? 'ok' : 'bad'}
            title={r.passed ? 'Passed. No overbooking.' : 'Failed. The counts are wrong.'}
          >
            {r.held} {r.held === 1 ? 'approval' : 'approvals'} got a place. The other {r.refused} were refused.
          </Notice>
          <dl className="text-base">
            {[
              ['Approvals sent', r.sent],
              ['Places held', r.held],
              ['Refused, no places left', r.refused],
              ['Places left', r.left],
              ['Overbooked', r.overbooked],
            ].map(([label, n]) => (
              <div key={label} className="flex justify-between border-t border-layer-line py-2.5">
                <dt>{label}</dt>
                <dd className="font-semibold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
          <Note>
            Measured on this run at {when(r.at)}, over {r.connections} database connections. Each approval takes its
            place in one database step, so two can never both succeed.
          </Note>
        </>
      )}
      {!run.isPending && run.isError && reasonOf(run.error) !== 'limit' && (
        <Notice tone="bad" title="The test did not finish">
          The database did not answer in time, so there is no result. Guest bookings are not affected.
        </Notice>
      )}
      {!run.isPending && reasonOf(run.error) === 'limit' && <Problem error={run.error} />}
      {!run.isPending && start}
    </Page>
  )
}
