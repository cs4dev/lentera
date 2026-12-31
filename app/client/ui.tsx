import 'preline/plugins/dropdown'
import { type ButtonHTMLAttributes, type MouseEvent, type ReactNode, useEffect, useRef } from 'react'
import { extras, linePrice, longDate, type Tick, tickWords } from '../shared/catalogue.ts'
import { api, count, go, messageOf, money, useLoad } from './api.ts'

const looks = {
  main: 'bg-primary border-transparent text-white hover:bg-primary-hover disabled:bg-surface disabled:text-muted-foreground-2',
  plain: 'bg-layer border-layer-line text-layer-foreground hover:bg-layer-hover disabled:opacity-60',
  stop: 'bg-destructive border-transparent text-white hover:bg-destructive-hover disabled:opacity-60',
}
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: keyof typeof looks
  tall?: boolean
  busy?: boolean
}
export const Button = ({ look = 'plain', tall, busy, className = '', disabled, ...rest }: ButtonProps) => (
  <button
    type="button"
    disabled={disabled || busy}
    aria-busy={busy || undefined}
    className={`inline-flex items-center justify-center gap-x-2 rounded-lg border px-3 font-medium shadow-2xs ${tall ? 'min-h-14 text-base font-semibold' : 'min-h-11'} ${looks[look]} ${className}`}
    {...rest}
  />
)
export const TextButton = ({ className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button
    type="button"
    className={`min-h-11 text-left font-medium text-primary hover:underline ${className}`}
    {...rest}
  />
)
/** A real link, so it opens in a new tab, but without a page load. */
export const Link = ({
  to,
  className = 'font-medium text-primary hover:underline',
  children,
  ...rest
}: {
  to: string
  className?: string
  children: ReactNode
  'aria-current'?: 'page' | undefined
}) => (
  <a
    href={to}
    className={className}
    onClick={(e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return
      e.preventDefault()
      go(to)
    }}
    {...rest}
  >
    {children}
  </a>
)

const tones = {
  ok: 'bg-[#d7eee4] border-[#abd9c6] text-[#00504c]',
  ask: 'bg-[#fbf0cf] border-[#ecd48b] text-[#7a4200]',
  bad: 'bg-[#fff0eb] border-[#f4c4b8] text-[#88241c]',
  plain: 'bg-surface border-layer-line',
}
export const Notice = ({
  tone,
  title,
  children,
  big,
}: {
  tone: keyof typeof tones
  title?: string
  children?: ReactNode
  big?: boolean
}) => (
  <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3.5 ${tones[tone]}`}>
    {title && (big ? <h1 className="font-serif text-2xl">{title}</h1> : <h2 className="font-semibold">{title}</h2>)}
    {children && <div className={title ? 'mt-1' : ''}>{children}</div>}
  </div>
)
/** The last action's refusal, in words. */
export const Problem = ({ error }: { error: unknown }) =>
  error ? <Notice tone="bad">{messageOf(error)}</Notice> : null

export const Panel = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="rounded-xl border border-layer-line bg-layer p-4 shadow-2xs">
    {title && <h2 className="mb-2 text-base font-semibold">{title}</h2>}
    {children}
  </section>
)
export const Letter = ({ children }: { children: ReactNode }) => (
  <div className="rounded-xl border border-layer-line bg-layer px-4 py-3.5 text-[15px] leading-relaxed whitespace-pre-line shadow-2xs">
    {children}
  </div>
)
export const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-[13px] text-muted-foreground-2">{children}</p>
)
export const Ticked = ({ by, ticks }: { by: string; ticks: Tick[] }) =>
  ticks.length > 0 && (
    <p className="text-muted-foreground-2">
      {by}: <strong className="font-semibold text-foreground">{tickWords(ticks)}</strong>
    </p>
  )
export const Loading = ({ error }: { error?: unknown }) =>
  error ? (
    <Problem error={error} />
  ) : (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-3 py-2">
      <div className="h-5 w-1/2 rounded bg-border" />
      <div className="h-3.5 rounded bg-border" />
      <div className="h-3.5 w-4/5 rounded bg-border" />
    </div>
  )

export const Photo = ({ sku, className }: { sku: string; className: string }) => (
  <img
    src={`/img/${extras.get(sku)?.photo}.jpg`}
    alt=""
    className={`rounded-md bg-surface object-cover ${className}`}
  />
)
export const amount = (o: { sku: string; qty: number }) =>
  extras.get(o.sku)?.unit === 'person' ? count(o.qty, 'person', 'people') : '1 booking'
/** What the guest gets, with a photo, date and price. */
export const OfferList = ({ offers }: { offers: { sku: string; date: string; qty: number }[] }) => (
  <ul className="space-y-3">
    {offers.map((o) => (
      <li key={o.sku + o.date} className="flex items-center gap-3.5">
        <Photo sku={o.sku} className="h-20 w-28" />
        <div>
          <b className="font-semibold">{extras.get(o.sku)?.name}</b>
          <p className="text-muted-foreground-2">
            {longDate(o.date)}, {amount(o)}, {money(linePrice(o))}
          </p>
        </div>
      </li>
    ))}
  </ul>
)

/** A native dialog: focus stays inside, Escape cancels, focus returns to the button after. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="dialog-title"
      className="m-auto w-[min(480px,calc(100vw-32px))] rounded-xl border border-layer-line bg-layer p-6 text-foreground shadow-xl"
    >
      <h1 id="dialog-title" className="mb-2 text-xl font-semibold">
        {title}
      </h1>
      {children}
    </dialog>
  )
}

export const Wordmark = ({ children }: { children: ReactNode }) => (
  <span className="flex items-center gap-2.5 text-xl font-semibold tracking-tight whitespace-nowrap">
    <svg viewBox="0 0 26 22" className="h-5.5 w-6.5" aria-hidden="true">
      <circle cx="13" cy="9" r="7" fill="#efce93" />
      <path d="M0 21h26" stroke="#efce93" strokeWidth="2" />
    </svg>
    {children}
  </span>
)

export function TopBar() {
  const status = useLoad(['status'], () => api.status.query(), 10_000)
  const drafts = status.data?.drafts
  useEffect(() => {
    // The plugin has no export: it puts itself on window.
    ;(window as unknown as { HSDropdown: { autoInit(): void } }).HSDropdown.autoInit()
  }, [])
  return (
    <header className="flex items-center gap-4 bg-deep px-5 py-2 text-white">
      <Wordmark>Workspace</Wordmark>
      <span className="ml-auto hidden text-[13px] text-[#e0eee8] sm:block">
        {drafts &&
          (drafts.live ? `${drafts.left} of ${drafts.cap} live drafts left today` : 'Scripted drafts, no live AI')}
      </span>
      <div className="hs-dropdown relative ml-auto inline-flex [--auto-close:true] [--placement:bottom-right] sm:ml-0">
        <button
          id="roles"
          type="button"
          className="hs-dropdown-toggle inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-semibold whitespace-nowrap"
          aria-haspopup="menu"
          aria-expanded="false"
        >
          Change role
          <svg
            className="size-3.5 hs-dropdown-open:rotate-180"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="m3 6 5 5 5-5" />
          </svg>
        </button>
        <div
          role="menu"
          aria-labelledby="roles"
          className="hs-dropdown-menu z-20 hidden min-w-56 rounded-xl border border-layer-line bg-dropdown p-1.5 opacity-0 shadow-lg transition-[opacity] duration-100 hs-dropdown-open:opacity-100"
        >
          {[
            ['/guest', 'Guest'],
            ['/desk', 'Reservations associate'],
            ['/manager', 'Duty manager'],
            ['/owner', 'Product owner'],
            ['/', 'Back to start'],
          ].map(([to, label]) => (
            <button
              key={to}
              type="button"
              role="menuitem"
              onClick={() => go(to!)}
              className="block min-h-11 w-full rounded-lg px-3 text-left text-dropdown-item-foreground hover:bg-dropdown-item-hover focus:bg-dropdown-item-hover"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </header>
  )
}
