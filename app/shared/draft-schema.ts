// Kept apart from the checks so that the browser never loads Zod.
import { z } from 'zod'

const text = (max: number) => z.string().max(max)
export const draftSchema = z.object({
  summary: text(1000),
  needs: z.array(z.object({ label: text(200), quote: text(600) })).max(20),
  offers: z
    .array(z.object({ sku: text(40), date: text(10), qty: z.number().int().min(-1000).max(1000), why: text(300) }))
    .max(20),
  sources: z.array(z.object({ page: z.number().int(), claim: text(600), quote: text(600) })).max(20),
  escalate: z.boolean(),
  escalateReason: text(600),
  reply: text(5000),
})
export type Draft = z.infer<typeof draftSchema>
