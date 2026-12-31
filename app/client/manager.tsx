import { type ReactNode, useState } from 'react'
import { longDate } from '../shared/catalogue.ts'
import { api, go, isLost, time, useAct, useLoad, waited } from './api.ts'
import { Button, Letter, Link, Loading, Note, Notice, Problem, TextButton, Ticked, TopBar } from './ui.tsx'

type Item = Awaited<ReturnType<typeof api.manager.queue.query>>[number]
const Page = ({ children }: { children: ReactNode }) => (
  <div className="min-h-dvh">
    <TopBar />
    <main className="mx-auto max-w-md space-y-4 px-5 py-5 pb-16 text-base">{children}</main>
  </div>
)
const Title = ({ children }: { children: ReactNode }) => (
  <h1 className="text-[26px] leading-tight font-semibold tracking-tight">{children}</h1>
)

export function Manager({ id }: { id?: string }) {
  const { data, error } = useLoad(['queue'], () => api.manager.queue.query(), 3000)
  // Kept after it leaves the queue, so the result stays on screen until the manager moves on.
  const [open, setOpen] = useState<Item>()
  const item = data?.find((x) => x.id === id) ?? (open?.id === id ? open : undefined)
  if (item && open !== item && data?.includes(item)) setOpen(item)
  if (id && item) return <Decision key={id} item={item} />
  return (
    <Page>
      {!data && <Loading error={error} />}
      {data && id && <Notice tone="plain">That one is no longer waiting for you.</Notice>}
      {data?.length === 0 && (
        <>
          <Title>Nothing is waiting</Title>
          <p>New complaints and promises appear here on their own.</p>
        </>
      )}
      {data && data.length > 0 && <Title>{data.length} waiting for you</Title>}
      {data && error && <Notice tone="ask">No connection. This list may be out of date.</Notice>}
      <ul className="space-y-3">
        {data?.map((x) => (
          <li key={x.id}>
            <Link
              to={`/manager/${x.id}`}
              className="block rounded-xl border border-layer-line bg-layer px-4 py-3.5 shadow-2xs hover:bg-layer-hover"
            >
              <b className="block text-[17px] font-semibold">{x.guest}</b>
              {x.kind === 'promise' ? 'Promise to authorise' : x.subject}
              <span className="block text-muted-foreground-2">{x.waitingSince && waited(x.waitingSince)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  )
}

function Decision({ item }: { item: Item }) {
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(true)
  const send = useAct(
    (x: { authorise: boolean } | { note: string }) =>
      'note' in x
        ? api.manager.outcome.mutate({ id: item.id, note: x.note })
        : api.manager.decide.mutate({ id: item.id, ...x }),
    () => setEditing(false),
  )
  const last = send.variables
  if (send.isSuccess)
    return (
      <Page>
        <Notice tone="ok" big title="Sent">
          Reservations can see your decision. Recorded at {time(new Date(send.submittedAt))}.
        </Notice>
        <Button look="main" tall className="w-full" onClick={() => go('/manager')}>
          Next
        </Button>
      </Page>
    )
  if (isLost(send.error) && last)
    return (
      <Page>
        <Notice tone="bad" big title="Not sent yet">
          No signal. We cannot tell that your{' '}
          {'note' in last ? 'note' : `decision to ${last.authorise ? 'authorise' : 'decline'}`} was recorded. It is safe
          to try again.
        </Notice>
        <Button look="main" tall className="w-full" busy={send.isPending} onClick={() => send.mutate(last)}>
          Try again
        </Button>
        <Button tall className="w-full" onClick={() => send.reset()}>
          Go back
        </Button>
      </Page>
    )
  const about = `${item.guest}, ${item.room}, ${longDate(item.arrive)} to ${longDate(item.depart)}.`
  const busy = send.isPending || !editing
  return (
    <Page>
      <TextButton onClick={() => go('/manager')}>Back to waiting</TextButton>
      {item.kind === 'promise' ? (
        <>
          <Title>Authorise this promise?</Title>
          <p className="text-muted-foreground-2">{about}</p>
          <Ticked by="Ticked by the guest" ticks={item.ticks} />
          <h2 className="font-semibold">What the guest would read</h2>
          <Letter>{item.promises.join('\n\n')}</Letter>
          <details>
            <summary className="min-h-11 cursor-pointer py-2 font-medium text-primary">
              Read what the guest wrote
            </summary>
            <Letter>{item.body}</Letter>
          </details>
          <Problem error={send.error} />
          <Button look="main" tall className="w-full" busy={busy} onClick={() => send.mutate({ authorise: true })}>
            Authorise
          </Button>
          <Button tall className="w-full" busy={busy} onClick={() => send.mutate({ authorise: false })}>
            Decline
          </Button>
          <Note>Either way it returns to reservations, who send the reply.</Note>
        </>
      ) : (
        <>
          <Title>{item.subject}</Title>
          <p className="text-muted-foreground-2">
            {about} {item.notes && `${item.notes}.`}
          </p>
          <Ticked by="Ticked by the guest" ticks={item.ticks} />
          <Letter>{item.body}</Letter>
          <a
            href={`tel:${item.phone.replaceAll(' ', '')}`}
            className="flex min-h-14 items-center justify-center rounded-lg border border-layer-line bg-layer font-semibold shadow-2xs"
          >
            Call {item.guest.split(' ')[0]}, {item.phone}
          </a>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              send.mutate({ note })
            }}
          >
            <label className="block font-semibold">
              What was agreed
              <textarea
                rows={3}
                required
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="mt-1.5 block w-full rounded-lg border border-line-3 bg-layer px-4 py-3 font-normal"
              />
            </label>
            <Problem error={send.error} />
            <Button look="main" tall type="submit" className="w-full" busy={busy} disabled={!note.trim()}>
              Save and close
            </Button>
          </form>
        </>
      )}
    </Page>
  )
}
