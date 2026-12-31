const need = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env.`)
  return value
}
export const env = {
  databaseUrl: () => need('DATABASE_URL'),
  port: () => Number(need('PORT')),
  host: process.env.HOST ?? '127.0.0.1',
  /** Live only when asked for, so a stray key never spends money. */
  live: process.env.LIVE === '1',
  draftCap: Number(process.env.DRAFT_CAP ?? 50),
}

type Fields = Record<string, unknown>
const write = (level: string, message: string, fields: Fields) =>
  process.stdout.write(`${JSON.stringify({ ...fields, at: new Date().toISOString(), level, message })}\n`)
/** An error whose text is ours, so it is safe to log. */
export class Known extends Error {}
/** Other errors can quote guest or model text (JSON, validation, SQL), so only the name, code and place are kept. */
const describe = (error: unknown) => {
  if (!(error instanceof Error)) return { error: 'unknown' }
  if (error instanceof Known) return { error: error.message }
  const { code, status } = error as { code?: unknown; status?: unknown }
  const place = error.stack?.match(/[\w.-]+\.[jt]sx?:\d+:\d+(?=\)?$)/m)?.[0]
  return { error: error.name, code: code ?? status, place }
}
/** One JSON line per event. Never pass guest text to it. */
export const log = {
  info: (message: string, fields: Fields = {}) => write('info', message, fields),
  error: (message: string, error: unknown, fields: Fields = {}) =>
    write('error', message, {
      ...fields,
      ...describe(error),
    }),
}
