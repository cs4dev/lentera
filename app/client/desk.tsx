import { type ReactNode, useEffect, useRef, useState } from 'react'
import { extras, linePrice, longDate, nights, total } from '../shared/catalogue.ts'
import { type CheckResult, claimIn, type Draft, unsourced } from '../shared/checks.ts'
import { api, cache, count, go, money, reasonOf, useAct, useLoad, when } from './api.ts'
import { NotFound } from './main.tsx'
import {
  amount,
  Button,
  Letter,
  Link,
  Loading,
  Note,
  Notice,
  OfferList,
  Photo,
  Problem,
  TextButton,
  Ticked,
  TopBar,
} from './ui.tsx'

type Message = Awaited<ReturnType<typeof api.desk.message.query>>
type State = Message['state']

const stateWords: Record<State, [string, string]> = {
  new: ['New', 'text-muted-foreground-2'],
  drafting: ['Drafting', 'text-muted-foreground-2'],
  locked: ['Someone is answering', 'text-[#7a4200]'],
  failed: ['Draft failed', 'text-[#9f0712]'],
  manager: ['For duty manager', 'text-[#7a4200]'],
  ready: ['Ready to approve', 'text-[#005f5a]'],
  paused: ['Holds paused', 'text-[#7a4200]'],
  promising: ['Promise needs a yes', 'text-[#7a4200]'],
  problem: ['Draft has a problem', 'text-[#9f0712]'],
  promise: ['Waiting for duty manager', 'text-[#7a4200]'],
  handover: ['With duty manager', 'text-[#005f5a]'],
  approved: ['Approved', 'text-[#005f5a]'],
  answered: ['Answered', 'text-[#005f5a]'],
  booked: ['Booked', 'text-[#005f5a]'],
  declined: ['Guest declined', 'text-muted-foreground-2'],
  expired: ['Hold expired', 'text-[#7a4200]'],
  closed: ['Closed', 'text-muted-foreground-2'],
}
const needsWork: State[] = ['new', 'failed', 'manager', 'ready', 'paused', 'promising', 'problem', 'expired']

export function Desk({ id }: { id?: string }) {
  const inbox = useLoad(['inbox'], () => api.desk.inbox.query(), 4000)
  const rows = inbox.data ?? []
  const next = rows.find((r) => r.id !== id && needsWork.includes(r.state))
  const first = rows.find((r) => needsWork.includes(r.state))
  useEffect(() => {
    // On a wide screen the first open message shows beside the inbox at once.
    if (!id && first && matchMedia('(min-width: 1024px)').matches) go(`/desk/${first.id}`, true)
  }, [id, first])
  const onNext = () => go(next ? `/desk/${next.id}` : '/desk/done')
  return (
    <div className="min-h-dvh">
      <TopBar />
      <div className="lg:grid lg:grid-cols-[272px_minmax(0,1fr)]">
        <nav
          aria-label="Guest messages"
          className={`border-layer-line bg-layer p-2.5 lg:block lg:min-h-[calc(100dvh-60px)] lg:border-r ${id ? 'hidden' : ''}`}
        >
          <h2 className="px-2.5 py-2 font-semibold">Guest inbox</h2>
          {!inbox.data && <Loading error={inbox.error} />}
          {rows.map((r) => {
            const [words, colour] = stateWords[r.state]
            return (
              <Link
                key={r.id}
                to={`/desk/${r.id}`}
                aria-current={r.id === id ? 'page' : undefined}
                className={`mb-0.5 block rounded-lg border p-2.5 ${r.id === id ? 'border-[#9fcaba] bg-[#e3f1eb]' : 'border-transparent hover:bg-layer-hover'}`}
              >
                <b className="block font-semibold">{r.guest}</b>
                <span className="block text-[13px] text-muted-foreground-2">{r.subject}</span>
                <span className={`mt-1 block text-[13px] font-semibold ${colour}`}>
                  {words}
                  {r.mine && <span className="font-normal text-muted-foreground-2">, your request</span>}
                </span>
              </Link>
            )
          })}
        </nav>
        <div className="min-w-0">
          {id && (
            <div className="px-5 pt-3 lg:hidden">
              <Link to="/desk">Back to the inbox</Link>
            </div>
          )}
          {id === 'done' && <Done rows={rows} />}
          {id && id !== 'done' && <Open key={id} id={id} onNext={onNext} />}
          {!id && inbox.data && !first && <Done rows={rows} />}
        </div>
      </div>
    </div>
  )
}

function Done({ rows }: { rows: { state: State }[] }) {
  const has = (...states: State[]) => rows.filter((r) => states.includes(r.state)).length
  const open = rows.filter((r) => needsWork.includes(r.state)).length
  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <h1 className="mb-2 text-3xl font-semibold">
        {open ? `${count(open, 'message')} still open` : 'Every message is answered'}
      </h1>
      <p className="text-base">
        {has('approved', 'answered', 'booked')} approved, {has('promise', 'handover')} with the duty manager. The demo
        resets at 04:00 Singapore time, or the product owner can reset it now.
      </p>
    </main>
  )
}

const Layout = ({ children, rail, railTone }: { children: ReactNode; rail: ReactNode; railTone?: boolean }) => (
  <main className="grid items-start gap-5 p-5 xl:grid-cols-[minmax(0,1fr)_320px]">
    <div className="min-w-0 space-y-4">{children}</div>
    <aside
      className={`space-y-3 rounded-xl border bg-layer p-4 shadow-2xs xl:sticky xl:top-5 ${railTone ? 'border-[#dc9d90]' : 'border-layer-line'}`}
    >
      {rail}
    </aside>
  </main>
)
const Heading = ({ m }: { m: Message }) => (
  <div>
    <h1 className="text-2xl leading-tight font-semibold tracking-tight">{m.subject}</h1>
    <p className="mt-1 text-muted-foreground-2">
      {m.guest}, {count(m.stay.party, 'guest')}. {m.stay.room}, {longDate(m.stay.arrive)} to {longDate(m.stay.depart)}.{' '}
      <strong className="font-semibold text-foreground">
        {[
          ...m.conditions.map((c) => `${c[0]?.toUpperCase()}${c.slice(1)}.`),
          m.stay.notes && `Profile: ${m.stay.notes}.`,
        ]
          .filter(Boolean)
          .join(' ')}
      </strong>
    </p>
  </div>
)

const hiddenWords: Record<string, string> = {
  GUEST: 'guest hidden',
  EMAIL: 'email hidden',
  PHONE: 'phone hidden',
  CARD: 'card hidden',
  PASSPORT: 'passport hidden',
}
/** Marks the passages that a draft quotes. */
function marked(text: string, quotes: string[]): ReactNode[] {
  const wanted = quotes.filter((q) => q.trim())
  if (!wanted.length) return [text]
  const pattern = new RegExp(`(${wanted.map((q) => q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g')
  return text.split(pattern).map((part, i) =>
    i % 2 ? (
      <mark key={i} className="rounded-xs bg-[#d7eee5] px-0.5 text-inherit">
        {part}
      </mark>
    ) : (
      part
    ),
  )
}
function GuestMessage({ m }: { m: Message }) {
  const [masked, setMasked] = useState(false)
  return (
    <section>
      <Ticked by="Ticked by the guest" ticks={m.ticks} />
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <h2 className="font-semibold">{masked ? 'What the AI reads' : 'Guest message'}</h2>
        <TextButton onClick={() => setMasked(!masked)}>
          {masked ? 'Show the original' : 'Show what the AI reads'}
        </TextButton>
      </div>
      <Letter>
        {masked
          ? m.aiReads.split(/\[(GUEST|EMAIL|PHONE|CARD|PASSPORT)\]/).map((part, i) =>
              i % 2 ? (
                <b key={i} className="font-semibold text-muted-foreground-2">
                  [{hiddenWords[part]}]
                </b>
              ) : (
                part
              ),
            )
          : marked(m.body, m.draft?.needs.map((n) => n.quote) ?? [])}
      </Letter>
    </section>
  )
}

const Icon = ({ kind }: { kind: 'ok' | 'no' | 'ask' | 'now' }) => (
  <svg
    viewBox="0 0 16 16"
    aria-hidden="true"
    className={`mt-0.5 size-4 shrink-0 ${kind === 'ok' ? 'text-[#00786f]' : ''}`}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path
      d={
        {
          ok: 'm3 8.5 3.2 3.2L13 5',
          no: 'm4 4 8 8m0-8-8 8',
          ask: 'M8 3v6m0 3.5v.01',
          now: 'M8 4.5V8l2.3 1.5M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0',
        }[kind]
      }
    />
  </svg>
)
const Steps = ({ steps, writing }: { steps: Message['steps']; writing?: boolean }) => (
  <ol className="mt-2 grid gap-x-5 gap-y-2 sm:grid-cols-2">
    {steps.map((s, i) => (
      <li key={i} className={`flex gap-2 ${s.text.startsWith('Missed') ? 'font-semibold text-[#9f0712]' : ''}`}>
        <Icon kind={s.no ? 'no' : 'ok'} />
        <span>
          {s.text}
          <small className="block text-[13px] font-normal text-muted-foreground-2">{s.detail}</small>
        </span>
      </li>
    ))}
    {writing && (
      <li className="flex gap-2">
        <Icon kind="now" />
        Writing the reply
      </li>
    )}
  </ol>
)

function Open({ id, onNext }: { id: string; onNext: () => void }) {
  const [quick, setQuick] = useState(false)
  const { data: m, error } = useLoad(['message', id], () => api.desk.message.query({ id }), quick ? 500 : 3000)
  const ai = useLoad(['status'], () => api.status.query(), 10_000).data
  useEffect(() => {
    setQuick(m?.state === 'drafting')
    void cache.invalidateQueries({ predicate: (q) => q.queryKey.includes('inbox') }) // both columns agree
  }, [m?.state])

  const draft = useAct(
    (x: { redraft: boolean; instruction?: string }) => api.desk.draft.mutate({ id, ...x }),
    () => setQuick(true),
  )
  const act = useAct((run: () => Promise<unknown>) => run())
  if (reasonOf(error) === 'not_found') return <NotFound />
  if (!m)
    return (
      <div className="p-5">
        <Loading error={error} />
      </div>
    )

  const busy = act.isPending || draft.isPending
  const failed = act.error ?? draft.error
  const nextButton = (main = true) => (
    <Button look={main ? 'main' : 'plain'} onClick={onNext}>
      Next open message
    </Button>
  )
  const handOver = (look: 'main' | 'plain' = 'plain') => (
    <Button look={look} busy={busy} onClick={() => act.mutate(() => api.desk.handOver.mutate({ id }))}>
      Hand to duty manager
    </Button>
  )
  const page = (body: ReactNode, rail: ReactNode) => (
    <Layout
      rail={
        <div className="grid gap-2">
          {rail}
          <Problem error={failed} />
        </div>
      }
    >
      <Heading m={m} />
      {body}
    </Layout>
  )
  const paused = ai?.ai.paused ? (
    <Notice tone="ask" title="AI drafting is paused by the product owner">
      Reason: {ai.ai.reason}. You can still reply yourself.
    </Notice>
  ) : null
  const offers = m.draft?.offers.length ? <OfferList offers={m.draft.offers} /> : null
  const sum = money(total(m.draft?.offers ?? []))

  if (m.state === 'new' || m.state === 'failed')
    return page(
      <>
        {m.state === 'failed' && (
          <Notice tone="bad" title="The AI could not write a draft">
            Nothing was changed. Try again, or write the reply yourself. The checks work either way.
          </Notice>
        )}
        {paused}
        {m.stay.room === 'Pool villa' && (
          <img
            src="/img/pool-villa.jpg"
            alt="Pool villa with a private pool and daybed"
            className="h-45 w-full rounded-xl object-cover object-[50%_62%]"
          />
        )}
        <GuestMessage m={m} />
      </>,
      <>
        {!ai?.ai.paused && (
          <Button look="main" busy={busy} onClick={() => draft.mutate({ redraft: false })}>
            {m.state === 'failed' ? 'Try again' : 'Draft with AI'}
          </Button>
        )}
        <Button
          look={ai?.ai.paused ? 'main' : 'plain'}
          busy={busy}
          onClick={() => act.mutate(() => api.desk.writeByHand.mutate({ id }))}
        >
          Write it myself
        </Button>
        {handOver()}
        <Note>
          {ai && !ai.drafts.live && 'Drafts are scripted here: no AI model is called. '}
          {ai?.drafts.live &&
            ai.drafts.left === 0 &&
            "Today's live drafts are used up, so you will get a scripted draft. "}
          {ai?.drafts.live &&
            'The AI reads the message, looks up extras, free places and the handbook, then writes the reply. '}
          Names, contact details and card numbers are hidden before anything is drafted.
        </Note>
      </>,
    )
  if (m.state === 'drafting')
    return page(
      <>
        <section className="rounded-xl border border-[#cadfd6] bg-[#eaf3ef] p-4" aria-live="polite">
          <h2 className="font-semibold text-primary">Writing a draft</h2>
          <Steps steps={m.steps} writing />
        </section>
        <section>
          <h2 className="mb-1.5 font-semibold">Reply</h2>
          <Letter>{m.partial || <span className="text-muted-foreground-2">Not started yet</span>}</Letter>
        </section>
      </>,
      <>
        <Button look="main" disabled>
          Drafting…
        </Button>
        <Button busy={busy} onClick={() => act.mutate(() => api.desk.cancelDraft.mutate({ id }))}>
          Cancel
        </Button>
        <Note>You can open another message. The draft will be here when you return.</Note>
      </>,
    )
  if (m.state === 'locked')
    return page(
      <>
        <Notice tone="ask" title="Someone else is answering this">
          {m.lockedAt && `They last typed at ${when(m.lockedAt)}. `}The reply is locked so you do not overwrite each
          other.
        </Notice>
        <GuestMessage m={m} />
      </>,
      <>
        {nextButton()}
        <Button busy={busy} onClick={() => act.mutate(() => api.desk.takeOver.mutate({ id }))}>
          Take it over
        </Button>
        <Note>Taking over keeps what they have written.</Note>
      </>,
    )
  if (m.status === 'promise')
    return page(
      <>
        <Notice
          tone="ask"
          title={m.waitingSince ? `With the duty manager since ${when(m.waitingSince)}` : 'With the duty manager'}
        >
          They decide on the promise in this reply.
        </Notice>
        <Letter>{m.draft?.reply}</Letter>
      </>,
      <>
        {nextButton()}
        <Button busy={busy} onClick={() => act.mutate(() => api.desk.takeBack.mutate({ id }))}>
          Take it back and edit
        </Button>
        <Note>Once the duty manager answers, this comes back to you.</Note>
      </>,
    )
  if (m.status === 'handover' || (m.status === 'closed' && m.managerNote))
    return page(
      <>
        {m.managerNote ? (
          <Notice tone="ok" title="The duty manager has dealt with this">
            {m.managerNote}
          </Notice>
        ) : (
          <Notice
            tone="ok"
            title={m.waitingSince ? `With the duty manager since ${when(m.waitingSince)}` : 'With the duty manager'}
          >
            They will contact the guest. You will see the outcome here.
          </Notice>
        )}
        <GuestMessage m={m} />
      </>,
      nextButton(),
    )
  if (m.status === 'approved')
    return page(
      <>
        <Notice tone="ok" title={`Approved, ${sum}. ${m.expiresAt ? `Held until ${when(m.expiresAt)}.` : ''}`}>
          If the guest has not answered by then, the places are released. No email is sent in this demo.
        </Notice>
        {offers}
        <Letter>{m.draft?.reply}</Letter>
      </>,
      <>
        <h2 className="font-semibold">Waiting for the guest</h2>
        <Note>They can answer on their own page. If they call instead, record it here.</Note>
        <Button busy={busy} onClick={() => act.mutate(() => api.desk.confirm.mutate({ id }))}>
          Guest confirmed by phone
        </Button>
        <Button busy={busy} onClick={() => act.mutate(() => api.desk.decline.mutate({ id }))}>
          Guest declined by phone
        </Button>
        {nextButton()}
        <TextButton onClick={() => act.mutate(() => api.desk.endHold.mutate({ id }))}>
          Demo: skip the 24 hours
        </TextButton>
      </>,
    )
  if (m.status === 'answered' || m.status === 'booked')
    return page(
      <>
        <Notice tone="ok" title={m.status === 'booked' ? `Booked, ${sum}` : 'Reply approved'}>
          {m.status === 'booked' && m.decidedAt
            ? `The guest confirmed at ${when(m.decidedAt)}. These places are theirs.`
            : 'No places were needed.'}
        </Notice>
        {offers}
        <Letter>{m.draft?.reply}</Letter>
      </>,
      nextButton(),
    )
  if (m.status === 'declined' || m.status === 'expired' || m.status === 'closed')
    return page(
      <>
        {m.status === 'declined' && (
          <Notice tone="plain" title="Guest declined. Places released.">
            These extras are available to other guests again.
          </Notice>
        )}
        {m.status === 'expired' && (
          <Notice tone="ask" title={m.decidedAt ? `The hold ended at ${when(m.decidedAt)}` : 'The hold ended'}>
            The guest did not answer in time, so the places were released. They may still be free.
          </Notice>
        )}
        {m.status === 'closed' && <Notice tone="plain" title="Closed without booking" />}
        {offers}
      </>,
      <>
        {m.status === 'expired' && (
          <Button look="main" busy={busy} onClick={() => act.mutate(() => api.desk.approve.mutate({ id }))}>
            Check and hold again
          </Button>
        )}
        {m.status === 'declined' && nextButton()}
        {m.status !== 'closed' && (
          <>
            <Button busy={busy} onClick={() => act.mutate(() => api.desk.reopen.mutate({ id }))}>
              Write a new reply
            </Button>
            <Button busy={busy} onClick={() => act.mutate(() => api.desk.close.mutate({ id }))}>
              Close without booking
            </Button>
          </>
        )}
        {m.status === 'closed' && nextButton()}
      </>,
    )
  if (!m.draft) return null
  return (
    <Editor
      key={m.version}
      m={m}
      start={m.draft}
      paused={ai?.ai.paused ? paused : null}
      canRewrite={!!ai?.drafts.live && ai.drafts.left > 0 && !ai.ai.paused}
      capReached={!!ai?.drafts.live && ai.drafts.left === 0}
      onDraft={(instruction) => draft.mutateAsync({ redraft: true, instruction })}
      onNext={onNext}
    />
  )
}

interface EditorProps {
  m: Message
  start: Draft
  paused: ReactNode
  canRewrite: boolean
  capReached: boolean
  onDraft: (instruction?: string) => Promise<unknown>
  onNext: () => void
}
function Editor({ m, start, paused, canRewrite, capReached, onDraft, onNext }: EditorProps) {
  const id = m.id
  const [draft, setDraft] = useState(start)
  const [view, setView] = useState<'reply' | 'offers' | number>('reply')
  const [instruction, setInstruction] = useState('')
  // Each view starts at its top. The braces matter: newer browsers return a promise from scrollTo.
  useEffect(() => {
    scrollTo(0, 0)
  }, [view])
  const [dirty, setDirty] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef(start)
  const unsaved = useRef(false)
  // Places that were free while this reply was open, then went.
  const hadPlaces = useRef(false)

  const save = useAct((d: Draft) => api.desk.save.mutate({ id, version: m.version, draft: d }))
  const flush = async () => {
    clearTimeout(timer.current)
    if (!unsaved.current) return
    const sent = latest.current
    await save.mutateAsync(sent)
    if (latest.current === sent) {
      unsaved.current = false
      setDirty(false)
    }
  }
  const flushRef = useRef(flush)
  flushRef.current = flush
  const change = (d: Draft) => {
    const next = { ...d, sources: d.sources.filter((s) => claimIn(d.reply, s.claim)) }
    latest.current = next
    unsaved.current = true
    setDraft(next)
    setDirty(true)
    if (act.isError) act.reset() // an old refusal does not describe the new text
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flushRef.current().catch(() => {}), 400)
  }
  // Leaving the message saves whatever was typed in the last moment.
  useEffect(
    () => () => {
      void flushRef.current().catch(() => {})
    },
    [],
  )

  const act = useAct(async (run: () => Promise<unknown>) => {
    await flush()
    return run()
  })
  const placesGone = reasonOf(act.error) === 'places'
  const bad = m.checks.filter((c) => c.status !== 'pass')
  const passed = m.checks.filter((c) => c.status === 'pass')
  const availability = m.checks.find((c) => c.id === 'availability')
  if (availability?.status === 'pass' && draft.offers.length) hadPlaces.current = true
  const justGone = availability?.status === 'block' && hadPlaces.current && !dirty
  const unverified = availability?.status === 'ask'
  const complaint = m.state === 'manager'
  const promiseOnly = bad.length === 1 && bad[0]?.id === 'promises'
  const facts = unsourced(draft)
  const busy = act.isPending
  const sum = total(draft.offers)

  if (view === 'offers')
    return (
      <AddOffer
        m={m}
        draft={draft}
        onBack={() => setView('reply')}
        onAdd={(offer) => {
          change({ ...draft, offers: [...draft.offers, offer] })
          setView('reply')
        }}
      />
    )
  if (typeof view === 'number') return <HandbookPage page={view} draft={draft} onBack={() => setView('reply')} />

  const railTitle = dirty
    ? 'Checking…'
    : complaint
      ? 'This one is for the duty manager'
      : !bad.length
        ? 'All checks passed'
        : promiseOnly
          ? 'One promise needs a yes'
          : unverified && bad.length === 1
            ? 'Waiting for availability'
            : `${count(bad.length, 'problem')} to fix`
  return (
    <Layout
      railTone={!dirty && bad.some((c) => c.status === 'block') && !complaint}
      rail={
        <>
          <h2 className="text-base font-semibold" aria-live="polite">
            {railTitle}
          </h2>
          {complaint ? (
            <p>{draft.escalateReason || 'A manager needs to decide and call the guest.'}</p>
          ) : (
            <Checks bad={bad} passed={passed} left={m.left} stale={dirty} />
          )}
          <div className="grid gap-2">
            {complaint ? (
              <Button look="main" busy={busy} onClick={() => act.mutate(() => api.desk.handOver.mutate({ id }))}>
                Hand to duty manager
              </Button>
            ) : (
              <>
                {promiseOnly ? (
                  <Button
                    look="main"
                    busy={busy}
                    disabled={dirty}
                    onClick={() => act.mutate(() => api.desk.askPromise.mutate({ id }))}
                  >
                    Ask the duty manager
                  </Button>
                ) : (
                  <Button
                    look="main"
                    busy={busy}
                    disabled={dirty || bad.length > 0}
                    onClick={() => act.mutate(() => api.desk.approve.mutate({ id, draft: latest.current }))}
                  >
                    {draft.offers.length ? 'Approve and hold places' : 'Approve reply'}
                  </Button>
                )}
                {!paused && bad.length > 0 && !(unverified && bad.length === 1) && (
                  <Button busy={busy} onClick={() => act.mutate(() => onDraft())}>
                    {m.source === 'person'
                      ? 'Replace it with an AI draft'
                      : promiseOnly
                        ? 'Ask the AI to remove it'
                        : justGone || placesGone
                          ? 'Ask the AI for another option'
                          : 'Let the AI fix it'}
                  </Button>
                )}
                <Button busy={busy} onClick={() => act.mutate(() => api.desk.handOver.mutate({ id }))}>
                  Hand to duty manager
                </Button>
              </>
            )}
            {!placesGone && <Problem error={act.error ?? save.error} />}
            {!complaint && (
              <Note>
                The AI suggests; you decide. Edits are saved as you type. Places are held only when you approve.
              </Note>
            )}
            <TextButton onClick={onNext}>Next open message</TextButton>
          </div>
        </>
      }
    >
      <Heading m={m} />
      {paused}
      {m.source === 'scripted' && (
        <Notice tone="ask" title="This is a scripted draft">
          {capReached
            ? "Today's live drafts are used up. Live drafting returns at 04:00 Singapore time. The checks are the same."
            : 'It was written by hand or by simple rules, not by an AI model. The checks are the same.'}
        </Notice>
      )}
      {m.decision && (
        <Notice tone={m.decision === 'authorised' ? 'ok' : 'ask'} title={`The duty manager ${m.decision} the promise`}>
          {m.decision === 'authorised'
            ? 'You can approve this reply as it is.'
            : 'Take it out of the reply before you approve.'}
        </Notice>
      )}
      {placesGone ? (
        <Notice tone="bad" title="Not approved. Those places have just gone.">
          A colleague held them while you were writing. Your reply is unchanged and nothing is held for you.
        </Notice>
      ) : (
        justGone && (
          <Notice tone="bad" title="A place in this reply has just gone">
            {availability.problems.join(' ')} Your reply is unchanged.
          </Notice>
        )
      )}
      {unverified && (
        <Notice tone="ask" title="Approval is paused">
          The property system is not answering, so free places cannot be verified. Your reply is kept. The product owner
          has been alerted.
        </Notice>
      )}
      <GuestMessage m={m} />
      {m.steps.length > 0 && (
        <details open className="rounded-xl border border-[#cadfd6] bg-[#eaf3ef] p-4">
          <summary className="cursor-pointer font-semibold text-primary">How this was drafted</summary>
          <Steps steps={m.steps} />
        </details>
      )}
      <label className="block">
        <span className="font-semibold">{complaint ? 'Suggested first reply for the manager' : 'Reply'}</span>
        <textarea
          value={draft.reply}
          maxLength={5000}
          onChange={(e) => change({ ...draft, reply: e.target.value })}
          className="mt-1.5 field-sizing-content block min-h-48 w-full rounded-lg border border-line-3 bg-layer px-4 py-3 text-[15px] leading-relaxed"
        />
      </label>
      {draft.sources.length > 0 && (
        <ul className="space-y-1 text-[13px] text-muted-foreground-2">
          {draft.sources.map((s) => (
            <li key={`${s.page}${s.claim}`}>
              Source:{' '}
              <TextButton onClick={() => setView(s.page)}>
                {m.pages.find((p) => p.page === s.page)?.title ?? 'Handbook'}, page {s.page}
              </TextButton>{' '}
              for "{s.claim}"
            </li>
          ))}
        </ul>
      )}
      {!complaint &&
        facts.map((f) => (
          <div
            key={f}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#ecd48b] bg-[#fbf0cf] px-4 py-2.5 text-[#7a4200]"
          >
            <span>"{f}" has no source.</span>
            <Button busy={busy} onClick={() => act.mutate(() => api.desk.findSource.mutate({ id, claim: f }))}>
              Find it in the handbook
            </Button>
          </div>
        ))}
      {canRewrite && !complaint && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            act.mutate(() => onDraft(instruction))
          }}
        >
          <input
            aria-label="Tell the AI what to change"
            placeholder="Tell the AI what to change, such as: shorter, and mention the sunset"
            maxLength={200}
            required
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-line-3 bg-layer px-3.5"
          />
          <Button type="submit" busy={busy}>
            Rewrite
          </Button>
        </form>
      )}
      {!complaint && (
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <h2 className="font-semibold">Offers</h2>
            <strong className="font-semibold">{money(sum)}</strong>
          </div>
          {draft.offers.length === 0 && <p className="text-muted-foreground-2">No offers in this reply.</p>}
          <ul className="divide-y divide-layer-line rounded-xl border border-layer-line bg-layer shadow-2xs empty:hidden">
            {draft.offers.map((o, i) => (
              <li key={o.sku + o.date} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5">
                <Photo sku={o.sku} className="h-11 w-15" />
                <div className="min-w-40 flex-1">
                  {extras.get(o.sku)?.name}
                  <small className="block text-[13px] text-muted-foreground-2">
                    {money(extras.get(o.sku)?.price ?? 0)} per {extras.get(o.sku)?.unit}
                  </small>
                  {o.why && <small className="block text-[13px] text-primary">{o.why}</small>}
                </div>
                <span>{longDate(o.date)}</span>
                {extras.get(o.sku)?.unit === 'person' ? (
                  <label className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={m.stay.party}
                      value={o.qty}
                      aria-label={`People for ${extras.get(o.sku)?.name}`}
                      onChange={(e) =>
                        change({
                          ...draft,
                          offers: draft.offers.map((x, j) =>
                            j === i ? { ...x, qty: Math.trunc(Number(e.target.value)) || 1 } : x,
                          ),
                        })
                      }
                      className="w-14 rounded-lg border border-line-3 px-2 py-1.5"
                    />
                    {o.qty === 1 ? 'person' : 'people'}
                  </label>
                ) : (
                  <span>{amount(o)}</span>
                )}
                <span className="w-14 text-right tabular-nums">{money(linePrice(o))}</span>
                <TextButton
                  aria-label={`Remove ${extras.get(o.sku)?.name}`}
                  onClick={() => change({ ...draft, offers: draft.offers.filter((_, j) => j !== i) })}
                >
                  Remove
                </TextButton>
              </li>
            ))}
          </ul>
          <Button className="mt-3" onClick={() => setView('offers')}>
            Add an offer
          </Button>
        </section>
      )}
    </Layout>
  )
}

function Checks({
  bad,
  passed,
  left,
  stale,
}: {
  bad: CheckResult[]
  passed: CheckResult[]
  left: Message['left']
  stale: boolean
}) {
  return (
    <ul className={`space-y-2 ${stale ? 'opacity-60' : ''}`}>
      {bad.map((c) => (
        <li
          key={c.id}
          className={`flex gap-2 rounded-lg border p-3 ${c.status === 'ask' ? 'border-[#ecd48b] bg-[#fbf0cf] text-[#7a4200]' : 'border-[#f4c4b8] bg-[#fff0eb] text-[#88241c]'}`}
        >
          <Icon kind={c.status === 'ask' ? 'ask' : 'no'} />
          <div className="min-w-0">
            <b className="font-semibold">{c.title}</b>
            {c.problems.map((p) => (
              <p key={p}>{p}</p>
            ))}
            {c.id === 'availability' && c.status === 'block' && <Alternatives left={left} />}
          </div>
        </li>
      ))}
      {passed.map((c) => (
        <li key={c.id} className="flex gap-2">
          <Icon kind="ok" />
          {c.label}
        </li>
      ))}
    </ul>
  )
}
const Alternatives = ({ left }: { left: Message['left'] }) => (
  <>
    {Object.entries(left).map(([sku, days]) => {
      const free = Object.entries(days).filter(([, n]) => n > 0)
      return Object.values(days).some((n) => n === 0) || free.length ? (
        <p key={sku} className="mt-1 text-[13px]">
          {extras.get(sku)?.name}:{' '}
          {free.length ? free.map(([d, n]) => `${longDate(d)} has ${n}`).join(', ') : 'nothing free during this stay'}.
        </p>
      ) : null
    })}
  </>
)

interface AddProps {
  m: Message
  draft: Draft
  onBack: () => void
  onAdd: (o: Draft['offers'][number]) => void
}
function AddOffer({ m, draft, onBack, onAdd }: AddProps) {
  const days = nights(m.stay.arrive, m.stay.depart)
  const [date, setDate] = useState(draft.offers[0]?.date ?? days[1] ?? m.stay.arrive)
  const list = useLoad(['offers', m.id, date], () => api.desk.offers.query({ id: m.id, date }), 5000)
  const inReply = (sku: string) => draft.offers.some((o) => o.sku === sku && o.date === date)
  const row = (o: { sku: string; left: number; ruledOut: string[] }) => {
    const item = extras.get(o.sku)!
    const out = o.ruledOut.length > 0
    return (
      <li key={o.sku} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-2.5 pr-4">
        <Photo sku={o.sku} className={`h-18 w-27 ${out ? 'opacity-60 grayscale' : ''}`} />
        <div className="min-w-40 flex-1">
          <b className="font-semibold">{item.name}</b>
          <small className="block text-[13px] text-muted-foreground-2">{item.note}</small>
        </div>
        <span>
          {money(item.price)} per {item.unit}
        </span>
        {out ? (
          <span className="font-semibold text-[#9f0712]">Ruled out: {o.ruledOut.join(', ')}</span>
        ) : (
          <>
            <span className="w-14">{o.left} left</span>
            <Button
              aria-label={`Add ${item.name}`}
              disabled={o.left < 1}
              onClick={() =>
                onAdd({
                  sku: o.sku,
                  date,
                  qty: item.unit === 'person' ? Math.min(m.stay.party, o.left) : 1,
                  why: 'Added by hand',
                })
              }
            >
              Add
            </Button>
          </>
        )}
      </li>
    )
  }
  const shown = (list.data ?? []).filter((o) => !inReply(o.sku))
  const out = shown.filter((o) => o.ruledOut.length)
  const box = 'divide-y divide-layer-line rounded-xl border border-layer-line bg-layer'
  return (
    <Layout
      rail={
        <>
          <h2 className="font-semibold">In this reply, {money(total(draft.offers))}</h2>
          <ul className="space-y-1.5">
            {draft.offers.map((o) => (
              <li key={o.sku + o.date} className="flex justify-between gap-3">
                {extras.get(o.sku)?.name}
                <span>{money(linePrice(o))}</span>
              </li>
            ))}
          </ul>
          <Note>Adding an offer does not hold it. Mention it in the reply too: the checks compare both.</Note>
        </>
      }
    >
      <TextButton onClick={onBack}>Back to the reply</TextButton>
      <Heading m={m} />
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">Available on {longDate(date)}</h2>
        <label className="flex items-center gap-2 text-muted-foreground-2">
          Date
          <select
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-h-11 rounded-lg border border-line-3 bg-layer px-3 text-foreground"
          >
            {days.map((d) => (
              <option key={d} value={d}>
                {longDate(d)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!list.data && <Loading error={list.error} />}
      <ul className={box}>{shown.filter((o) => !o.ruledOut.length).map(row)}</ul>
      {out.length > 0 && (
        <>
          <h2 className="text-base font-semibold">Ruled out for this guest</h2>
          <ul className={box}>{out.map(row)}</ul>
        </>
      )}
    </Layout>
  )
}

function HandbookPage({ page, draft, onBack }: { page: number; draft: Draft; onBack: () => void }) {
  const { data, error } = useLoad(['page', page], () => api.desk.page.query({ page }))
  const used = draft.sources.filter((s) => s.page === page)
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-5 py-7">
      <TextButton onClick={onBack}>Back to the reply</TextButton>
      {!data && <Loading error={error} />}
      {data && (
        <>
          <div>
            <h1 className="text-2xl font-semibold">{data.title}</h1>
            <p className="text-muted-foreground-2">The Lentera handbook, page {data.page}. A fictional document.</p>
          </div>
          <Letter>
            {marked(
              data.body,
              used.map((s) => s.quote),
            )}
          </Letter>
          <Note>
            The reply says: {used.map((s) => `"${s.claim}"`).join(', ')}. The check confirms that this page was opened
            and holds the marked sentence. You confirm that it says what the reply claims.
          </Note>
        </>
      )}
    </main>
  )
}
