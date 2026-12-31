import { type ReactNode, useState } from 'react'
import { longDate, tickBoxes, tickNames, total } from '../shared/catalogue.ts'
import { api, count, go, money, reasonOf, useAct, useLoad, when } from './api.ts'
import { NotFound } from './main.tsx'
import { Button, Letter, Link, Loading, Note, Notice, OfferList, Problem, TextButton, Ticked } from './ui.tsx'

const Page = ({ children }: { children: ReactNode }) => (
  <div className="mx-auto min-h-dvh max-w-md bg-background px-5 pb-16 text-base">
    <header className="flex items-center justify-between py-3">
      <span className="font-serif text-[22px] text-deep">Lentera</span>
      <Link to="/">Switch role</Link>
    </header>
    <main className="space-y-4">{children}</main>
  </div>
)
const Title = ({ children }: { children: ReactNode }) => (
  <h1 className="font-serif text-[28px] leading-tight">{children}</h1>
)
const dates = (g: { arrive: string; depart: string }) => `${longDate(g.arrive)} to ${longDate(g.depart)}`

export function Guest({ stay, request }: { stay?: string; request?: string }) {
  if (!stay) return <Picker />
  return <Stay key={stay} stay={stay} request={request} />
}

function Picker() {
  const guests = useLoad(['guests'], () => api.guest.list.query())
  return (
    <Page>
      <Title>Choose a guest</Title>
      {!guests.data && <Loading error={guests.error} />}
      <ul className="space-y-2.5">
        {guests.data?.map((g) => (
          <li key={g.id}>
            <Link
              to={`/guest/${g.id}`}
              className="block rounded-xl border border-layer-line bg-layer px-4 py-3.5 shadow-2xs hover:bg-layer-hover"
            >
              <b className="block font-semibold">{g.name}</b>
              <span className="text-[15px] text-muted-foreground-2">
                {g.room}, {count(g.party, 'guest')}, {dates(g)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  )
}

type StayData = Awaited<ReturnType<typeof api.guest.stay.query>>
type Request = StayData['requests'][number]
const short: Record<Request['status'], string> = {
  waiting: 'Waiting for the team',
  manager: 'With the duty manager',
  held: 'Reply ready. Places are held for you',
  answered: 'Reply ready',
  booked: 'Booked',
  declined: 'Declined',
  ended: 'The hold ended',
  closed: 'Closed',
}

function Stay({ stay, request }: { stay: string; request?: string }) {
  const { data, error } = useLoad(['stay'], () => api.guest.stay.query({ stay }), 4000)
  if (error && reasonOf(error) === 'not_found') return <NotFound />
  if (!data)
    return (
      <Page>
        <Loading error={error} />
      </Page>
    )
  if (!request) return <Home data={data} />
  const found = data.requests.find((r) => r.id === request)
  return found ? <Reply stay={stay} r={found} /> : <NotFound />
}

function Home({ data }: { data: StayData }) {
  const [text, setText] = useState(data.example)
  const [ticks, setTicks] = useState(data.exampleTicks)
  const send = useAct(
    () => api.guest.send.mutate({ stay: data.id, body: text, ticks }),
    ({ id }) => go(`/guest/${data.id}/${id}`),
  )
  const latest = data.requests[0]
  return (
    <Page>
      {data.room === 'Pool villa' && (
        <img
          src="/img/pool-villa.jpg"
          alt="Your pool villa"
          className="h-42 w-full rounded-xl object-cover object-[50%_62%]"
        />
      )}
      <div>
        <Title>Welcome, {data.name.split(' ')[0]}</Title>
        <p className="mt-1 text-muted-foreground-2">
          {data.room}, {count(data.party, 'guest')}, {dates(data)}
        </p>
        <Link to="/guest">Change guest</Link>
      </div>
      {data.requests.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Your requests</h2>
          <ul className="space-y-2">
            {data.requests.map((r) => (
              <li key={r.id}>
                <Link
                  to={`/guest/${data.id}/${r.id}`}
                  className="block rounded-xl border border-layer-line bg-layer px-4 py-3 shadow-2xs hover:bg-layer-hover"
                >
                  <span className="line-clamp-2">{r.body}</span>
                  <span className="mt-1 block text-[15px] font-semibold text-primary">{short[r.status]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.left === 0 ? (
        <Limit reply={latest && `/guest/${data.id}/${latest.id}`} />
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            send.mutate()
          }}
        >
          <label className="block">
            <span className="font-semibold">What would you like?</span>
            <textarea
              rows={5}
              maxLength={500}
              required
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="mt-1.5 block w-full rounded-lg border border-line-3 bg-layer px-4 py-3 text-base leading-relaxed"
            />
          </label>
          <fieldset className="grid grid-cols-2 gap-x-3">
            <legend className="font-semibold">Anything we should know?</legend>
            <div className="col-span-2 mb-1">
              <Note>Tick any that apply to anyone in your group.</Note>
            </div>
            {tickNames.map((t) => (
              <label key={t} className="flex min-h-11 cursor-pointer items-center gap-2.5 last:col-span-2">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-primary"
                  checked={ticks.includes(t)}
                  onChange={(e) => setTicks(e.target.checked ? [...ticks, t] : ticks.filter((x) => x !== t))}
                />
                {tickBoxes[t]}
              </label>
            ))}
          </fieldset>
          <Note>
            {text.length} of 500 characters. This is a demo with a made-up guest. Please do not enter real personal
            details. Only you and the staff roles you open can see this. It is deleted at 04:00 Singapore time.
          </Note>
          <Problem error={send.error} />
          <Button look="main" tall type="submit" className="w-full" busy={send.isPending} disabled={!text.trim()}>
            {send.isPending ? 'Sending…' : 'Send request'}
          </Button>
          <Note>You can send {count(data.left, 'more request')} today.</Note>
        </form>
      )}
    </Page>
  )
}

const Limit = ({ reply }: { reply?: string }) => (
  <Notice tone="plain" title="That is three requests today">
    <p className="mb-3">This keeps the shared demo open for everyone. You can send more after 04:00 Singapore time.</p>
    <div className="grid gap-2">
      {reply && (
        <Button look="main" onClick={() => go(reply)}>
          See my latest request
        </Button>
      )}
      <Button onClick={() => go('/')}>Try a staff role</Button>
    </div>
  </Notice>
)

function Reply({ stay, r }: { stay: string; r: Request }) {
  const confirm = useAct(() => api.guest.confirm.mutate({ stay, id: r.id }))
  const decline = useAct(() => api.guest.decline.mutate({ stay, id: r.id }))
  const again = useAct(() => api.guest.askAgain.mutate({ stay, id: r.id }))
  const sum = money(total(r.offers))
  const all = r.offers.length === 2 ? 'both' : r.offers.length > 2 ? 'all' : ''
  const first = r.offers[0]
  const oneDay = new Set(r.offers.map((o) => o.date)).size === 1
  const askElse = (
    <Button tall className="w-full" onClick={() => go(`/guest/${stay}`)}>
      Ask for something else
    </Button>
  )
  return (
    <Page>
      {(r.status === 'waiting' || r.status === 'manager') && (
        <>
          <Title>We have your request</Title>
          <p>
            Nothing is booked yet.{' '}
            {r.status === 'manager' ? 'The duty manager will contact you.' : 'The reservations team will reply here.'}
          </p>
          <Letter>{r.body}</Letter>
          <Ticked by="You told us about" ticks={r.ticks} />
          {r.status === 'waiting' && (
            <Button look="main" tall className="w-full" onClick={() => go(`/desk/${r.id}`)}>
              Answer it as the reservations associate
            </Button>
          )}
          {askElse}
        </>
      )}
      {r.status === 'held' && (
        <>
          <Title>Your reply</Title>
          {r.heldUntil && (
            <p className="text-muted-foreground-2">Held for you until {when(r.heldUntil)}. Not booked yet.</p>
          )}
          <OfferList offers={r.offers} />
          <Letter>{r.reply}</Letter>
          <Problem error={confirm.error ?? decline.error} />
          <Button
            look="main"
            tall
            className="w-full"
            busy={confirm.isPending || decline.isPending}
            onClick={() => confirm.mutate()}
          >
            {`Confirm${all ? ` ${all}` : ''}, ${sum}`}
          </Button>
          <Button
            tall
            className="w-full"
            busy={confirm.isPending || decline.isPending}
            onClick={() => decline.mutate()}
          >
            Decline
          </Button>
        </>
      )}
      {r.status === 'answered' && (
        <>
          <Title>Your reply</Title>
          <Letter>{r.reply}</Letter>
          {askElse}
        </>
      )}
      {r.status === 'booked' && (
        <>
          <Notice tone="ok" big title={first && oneDay ? `Booked for ${longDate(first.date)}` : 'Booked'}>
            {r.allergies.length > 0 && `Your ${r.allergies.join(' and ')} is noted. `}Nothing to pay in this demo.
          </Notice>
          <OfferList offers={r.offers} />
          {askElse}
        </>
      )}
      {r.status === 'declined' && (
        <>
          <Title>No problem</Title>
          <p>We have released {r.offers.length === 1 ? 'the place' : 'the places'}. Nothing is booked.</p>
          {askElse}
        </>
      )}
      {r.status === 'ended' && (
        <>
          <Notice tone="ask" big title={r.endedAt ? `This hold ended at ${when(r.endedAt)}` : 'This hold ended'}>
            Nothing is booked. The places may still be free, so we can check again.
          </Notice>
          <Problem error={again.error} />
          <Button look="main" tall className="w-full" busy={again.isPending} onClick={() => again.mutate()}>
            Ask the team to check again
          </Button>
          <Button tall className="w-full" onClick={() => go(`/guest/${stay}`)}>
            Write a new request
          </Button>
        </>
      )}
      {r.status === 'closed' && (
        <>
          <Title>This request is closed</Title>
          <p>The team has dealt with this one. Nothing is booked from it.</p>
          {askElse}
        </>
      )}
      <TextButton onClick={() => go(`/guest/${stay}`)}>Back to my stay</TextButton>
    </Page>
  )
}
