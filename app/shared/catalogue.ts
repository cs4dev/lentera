// Fictional resort, prices and extras (docs/resort.md). Prices are whole US dollars, never floats.

/** Health wording that no other condition explains. Rules out everything except transfers. */
export const healthMatter = 'health matter for the duty manager'
export type Condition =
  | 'pregnancy'
  | 'nut allergy'
  | 'shellfish allergy'
  | 'vegan or vegetarian'
  | 'limited mobility'
  | 'cannot swim'
  | 'child under 8'
  | typeof healthMatter

/** Facts a guest can tick on a request: the words beside the box, by the condition each one means. */
export const tickBoxes = {
  'nut allergy': 'Nut allergy',
  'shellfish allergy': 'Shellfish allergy',
  pregnancy: 'Pregnant',
  'child under 8': 'Child under 8',
  'cannot swim': 'Cannot swim',
  'limited mobility': 'Trouble with stairs',
  [healthMatter]: 'Another allergy or health need',
} satisfies Partial<Record<Condition, string>>
export type Tick = keyof typeof tickBoxes
export const tickNames = Object.keys(tickBoxes) as Tick[]
/** Ticks in a sentence, such as "nut allergy, trouble with stairs". */
export const tickWords = (ticks: Tick[]) => ticks.map((t) => tickBoxes[t].toLowerCase()).join(', ')

export interface Extra {
  sku: string
  name: string
  price: number
  /** person: quantity is people. booking: quantity is always 1. */
  unit: 'person' | 'booking'
  perDay: number
  /** Guest conditions that rule the item out. */
  avoid: Condition[]
  note: string
  photo: string
  /** Words a guest might use for it. Only the scripted drafts read these. */
  words: RegExp
}

export const catalogue: Extra[] = [
  {
    sku: 'SPA-PRENATAL',
    name: 'Prenatal massage',
    price: 130,
    unit: 'person',
    perDay: 2,
    avoid: [healthMatter],
    note: 'Side-lying, with an unscented rice bran lotion',
    photo: 'spa-prenatal',
    words: /prenatal|pregnan/i,
  },
  {
    sku: 'SPA-DUO',
    name: 'Couples oil ritual',
    price: 340,
    unit: 'booking',
    perDay: 2,
    avoid: ['nut allergy', 'pregnancy', healthMatter],
    note: 'Uses sweet almond oil',
    photo: 'spa-oil',
    words: /couples|oil ritual|(massage|spa|treatment).*(together|two|both)/i,
  },
  {
    sku: 'SPA-HERBAL',
    name: 'Herbal compress for two',
    price: 290,
    unit: 'booking',
    perDay: 2,
    avoid: ['pregnancy', healthMatter],
    note: 'Rice and lemongrass, no nut oils',
    photo: 'spa-herbal',
    words: /herbal|compress|(massage|spa|treatment).*(together|two|both)/i,
  },
  {
    sku: 'SPA-DEEP',
    name: 'Deep tissue massage',
    price: 165,
    unit: 'person',
    perDay: 4,
    avoid: ['pregnancy', healthMatter],
    note: 'Firm pressure, 75 minutes',
    photo: 'spa-herbal',
    words: /massage|deep tissue|spa|treatment/i,
  },
  {
    sku: 'DIN-GARDEN',
    name: 'Plant-based garden dinner',
    price: 75,
    unit: 'person',
    perDay: 12,
    avoid: [healthMatter],
    note: 'Nut-free and shellfish-free kitchen',
    photo: 'garden-dinner',
    words: /garden|dinner|vegan|vegetarian|plant-based/i,
  },
  {
    sku: 'DIN-BEACH',
    name: 'Seafood beach dinner',
    price: 220,
    unit: 'booking',
    perDay: 3,
    avoid: ['shellfish allergy', 'nut allergy', 'vegan or vegetarian', healthMatter],
    note: 'Prawns and lobster. The beach kitchen handles tree nuts',
    photo: 'beach-dinner',
    words: /seafood|beach dinner|lobster/i,
  },
  {
    sku: 'DIN-LIGHT',
    name: 'Lighthouse dinner for two',
    price: 680,
    unit: 'booking',
    perDay: 1,
    avoid: ['limited mobility', healthMatter],
    note: '112 steps, no lift',
    photo: 'lighthouse-dinner',
    words: /lighthouse/i,
  },
  {
    sku: 'EXP-REEF',
    name: 'Guided reef snorkel',
    price: 65,
    unit: 'person',
    perDay: 10,
    avoid: ['cannot swim', 'child under 8', healthMatter],
    note: 'Swimmers aged 8 and over',
    photo: 'reef',
    words: /reef|snorkel/i,
  },
  {
    sku: 'EXP-MANGROVE',
    name: 'Mangrove planting morning',
    price: 40,
    unit: 'person',
    perDay: 8,
    avoid: ['child under 8', healthMatter],
    note: 'Ages 8 and over, with an adult',
    photo: 'mangrove',
    words: /mangrove|planting/i,
  },
  {
    sku: 'TRF-BOAT',
    name: 'Private boat transfer',
    price: 180,
    unit: 'booking',
    perDay: 2,
    avoid: ['pregnancy'],
    note: '35 minutes from Port Maris',
    photo: 'boat',
    words: /boat/i,
  },
  {
    sku: 'TRF-CAR',
    name: 'Airport car transfer',
    price: 60,
    unit: 'booking',
    perDay: 10,
    avoid: [],
    note: '25 minutes to the jetty',
    photo: 'arrival-car',
    words: /\bcar\b|airport/i,
  },
]

export const extras = new Map(catalogue.map((c) => [c.sku, c]))
export const linePrice = (o: { sku: string; qty: number }) => (extras.get(o.sku)?.price ?? 0) * o.qty
export const total = (offers: { sku: string; qty: number }[]) => offers.reduce((sum, o) => sum + linePrice(o), 0)

const MONTHS = 'January February March April May June July August September October November December'.split(' ')
export const monthNames = MONTHS
export const longDate = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`
export const nights = (from: string, to: string) => {
  const days: string[] = []
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) days.push(new Date(t).toISOString().slice(0, 10))
  return days
}
