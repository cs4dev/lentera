import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { api, cache, go, parts, useLoad, usePath } from './api.ts'
import { Desk } from './desk.tsx'
import { Guest } from './guest.tsx'
import { Manager } from './manager.tsx'
import { Owner } from './owner.tsx'
import { Button, Link } from './ui.tsx'

const roles = [
  ['/guest', 'Guest', 'Explore your stay and make a request'],
  ['/desk', 'Reservations associate', 'Open guest inbox'],
  ['/manager', 'Duty manager', 'Review handovers'],
  ['/owner', 'Product owner', 'View AI activity'],
] as const

function Landing() {
  const drafts = useLoad(['status'], () => api.status.query()).data?.drafts
  return (
    <main className="grid min-h-dvh bg-ivory max-md:grid-rows-[32dvh_auto] md:grid-cols-[55fr_45fr]">
      <div className="relative isolate flex items-end overflow-hidden bg-deep p-6 text-white md:p-[8%]">
        <img
          src="/img/hero.jpg"
          alt="A lighthouse on the island at dusk"
          className="absolute inset-0 -z-20 size-full object-cover object-[54%_center]"
        />
        <div className="absolute inset-0 -z-10 bg-linear-to-b from-transparent from-40% to-[#061f2ada]" />
        <div>
          <h1 className="font-serif text-[clamp(54px,7vw,106px)] leading-none tracking-tight">Lentera</h1>
          <p className="mt-2 font-serif text-xl italic">An island that leaves the light on.</p>
        </div>
      </div>
      <div className="flex flex-col justify-between gap-6 px-6 py-6 md:px-[11%] md:pt-9">
        <nav aria-label="Choose your role" className="my-auto">
          <p className="mb-6 text-base leading-normal text-[#364f48]">
            <strong className="font-semibold text-deep">This is a demo.</strong> The resort, its guests and its prices
            are fictional. The photos are AI-generated.
          </p>
          <h2 className="mb-4 font-serif text-4xl text-deep">Log in as</h2>
          {roles.map(([to, name, what]) => (
            <Link
              key={to}
              to={to}
              className="flex items-center justify-between gap-4 border-t border-[#ced5ca] py-4 text-deep hover:bg-[#e8eee7]"
            >
              <span>
                <b className="block text-lg font-semibold">{name}</b>
                <span className="font-medium text-primary">{what}</span>
              </span>
              <svg
                className="size-5 shrink-0"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2.5 8h11m-4-4 4 4-4 4" />
              </svg>
            </Link>
          ))}
        </nav>
        <p className="text-[13px] leading-relaxed text-[#53645d]">
          No password.
          {drafts?.live && ` ${drafts.left} of ${drafts.cap} live drafts left today.`} Resets daily at 04:00 Singapore
          time.
          <br />
          No hotel group affiliation. No email is sent.
        </p>
      </div>
    </main>
  )
}

export const NotFound = () => (
  <main className="mx-auto max-w-xl px-6 py-24">
    <h1 className="mb-2 text-3xl font-semibold">This page does not exist</h1>
    <p className="mb-6 text-base">The link may be old, or the message may belong to an earlier demo run.</p>
    <Button look="main" onClick={() => go('/')}>
      Go to the start
    </Button>
  </main>
)

const titles: Record<string, string> = {
  guest: 'Your stay',
  desk: 'Guest inbox',
  manager: 'Waiting for you',
  owner: 'Activity',
}
function App() {
  usePath()
  const [first = '', ...rest] = parts()
  useEffect(() => {
    document.title = titles[first] ? `${titles[first]} · Lentera` : 'Lentera'
  }, [first])
  if (!first) return <Landing />
  if (first === 'guest' && rest.length <= 2) return <Guest stay={rest[0]} request={rest[1]} />
  if (first === 'desk' && rest.length <= 1) return <Desk id={rest[0]} />
  if (first === 'manager' && rest.length <= 1) return <Manager id={rest[0]} />
  if (first === 'owner' && rest.length <= 1) return <Owner page={rest[0]} />
  return <NotFound />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={cache}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
