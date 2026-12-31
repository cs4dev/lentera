import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createTRPCClient, httpLink, TRPCClientError } from '@trpc/client'
import { useSyncExternalStore } from 'react'
import type { AppRouter, Role } from '../server/router.ts'

// ---------- Address ----------

export const parts = () => location.pathname.split('/').filter(Boolean).map(decodeURIComponent)
const roleOf: Record<string, Role> = { guest: 'guest', desk: 'associate', manager: 'manager', owner: 'owner' }
/** What cached data belongs to: the role, and for a guest the stay. */
const scope = () => {
  const [first = '', second = ''] = parts()
  return first === 'guest' ? `guest/${second}` : first
}

// 'always': when the signal drops, a request must fail at once and say so, not wait in silence.
export const cache = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always', retry: 1, refetchOnWindowFocus: true },
    mutations: { networkMode: 'always' },
  },
})
const listeners = new Set<() => void>()
let shown = scope()
const moved = () => {
  if (scope() !== shown) cache.clear() // nobody sees data loaded for another role or guest
  shown = scope()
  for (const l of listeners) l()
}
addEventListener('popstate', moved)
export function go(path: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  moved()
  scrollTo(0, 0)
}
export const usePath = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => location.pathname,
  )

// ---------- Server ----------

export const api = createTRPCClient<AppRouter>({
  links: [httpLink({ url: '/trpc', headers: () => ({ 'x-role': roleOf[parts()[0] ?? ''] ?? '' }) })],
})
export const useLoad = <T>(key: unknown[], load: () => Promise<T>, every?: number) =>
  useQuery({ queryKey: [scope(), ...key], queryFn: load, refetchInterval: every })

/** Runs a change, then reloads everything on screen. */
export function useAct<In = void, Out = unknown>(
  run: (input: In) => Promise<Out>,
  then?: (out: Out, input: In) => void,
) {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: async (out, input) => {
      then?.(out, input)
      await queries.invalidateQueries()
    },
    // A refusal often means the screen is out of date.
    onError: () => queries.invalidateQueries(),
  })
}
type Failure = { reason: string | null; code: string }
const failure = (error: unknown) =>
  error instanceof TRPCClientError ? ((error.data ?? undefined) as Failure | undefined) : undefined
export const reasonOf = (error: unknown) => failure(error)?.reason ?? null
/** No answer from the server at all, so we cannot say that anything was recorded. */
export const isLost = (error: unknown) => error != null && !failure(error)
export const messageOf = (error: unknown) =>
  isLost(error) ? 'No connection. Nothing was sent. Try again.' : error instanceof Error ? error.message : ''

// ---------- Words ----------

const sgt = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Singapore', ...options })
const clock = sgt({ hour: '2-digit', minute: '2-digit' })
const day = sgt({ day: 'numeric', month: 'long' })
export type Moment = Date | string
export const time = (at: Moment) => clock.format(new Date(at))
/** "14:02 today", "14:02 tomorrow" or "14:02 on 3 January", in resort time. */
export function when(at: Moment) {
  const d = day.format(new Date(at))
  const offset = (days: number) => day.format(new Date(Date.now() + days * 864e5))
  return `${time(at)} ${d === offset(0) ? 'today' : d === offset(1) ? 'tomorrow' : `on ${d}`}`
}
export const waited = (since: Moment) => {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 60_000))
  return minutes < 1
    ? 'Just now'
    : minutes < 60
      ? `Waiting ${minutes} min`
      : `Waiting ${Math.floor(minutes / 60)} h ${minutes % 60} min`
}
export const money = (n: number) => `$${n.toLocaleString('en-US')}`
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
