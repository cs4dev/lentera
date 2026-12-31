// The nine plain-code checks. FROZEN logic (SPEC §4): it lives here only, never calls a model,
// and the server re-runs it on every approval.
import { type Condition, catalogue, extras, healthMatter, longDate, monthNames, type Tick, total } from './catalogue.ts'
import type { Draft } from './draft-schema.ts'

export type { Draft }
export const emptyDraft: Draft = {
  summary: '',
  needs: [],
  offers: [],
  sources: [],
  escalate: false,
  escalateReason: '',
  reply: '',
}

export interface Request {
  guest: string
  party: number
  arrive: string
  depart: string
  notes: string
  body: string
  /** Conditions the guest ticked. They add to what the words show and never remove anything. */
  ticks: Tick[]
}
export interface CheckContext {
  /** Places left for a line. undefined when that day is not on sale. */
  left: (sku: string, date: string) => number | undefined
  /** false while the property system is not answering. */
  verified: boolean
  /** Handbook pages opened while writing this reply. */
  opened: Map<number, { title: string; body: string }>
  /** Exact sentences the duty manager has authorised. */
  authorised: string[]
}
export type CheckId =
  'catalogue' | 'safety' | 'dates' | 'availability' | 'prices' | 'evidence' | 'sources' | 'manager' | 'promises'
export interface CheckResult {
  id: CheckId
  label: string
  /** block: fix it. ask: someone else must answer first. Both stop approval. */
  status: 'pass' | 'block' | 'ask'
  title: string
  problems: string[]
}

const rx = (source: string, flags = 'i') => new RegExp(source, flags)
// These run on guest text, so no repeated group may match the same words in two ways: that can hang.
const NUT = 'nuts?|peanuts?|almonds?|cashews?|walnuts?|hazelnuts?|pistachios?|pecans?|macadamias?|chestnuts?|pinenuts?'
const SHELLFISH =
  'shellfish|prawns?|shrimps?|lobsters?|crustaceans?|crabs?|crayfish|mussels?|oysters?|clams?|scallops?|squids?|octopus(?:es)?|calamari|mollus[ck]s?'
// "seafood" is also the name of a dinner, so it counts only as part of an allergy.
const FISH = '(?:seafood|fish)'
const JOIN = '(?:, and |, or |, | and | or )'
const ALLERGY = '[ -](?:allerg(?:y|ies)|intolerances?)'
const ALLERGIC_TO = '\\b(?:allergic|allergy|allergies|intolerant) to '

// The plain list of other allergens. Next to any allergy wording, one of these always goes to a person.
const OTHER_ALLERGEN =
  'eggs?|dairy|milk|lactose|cheese|butter|yogh?urt|sesame|soy|soya|tofu|wheat|gluten|barley|rye|oats?|corn|maize|penicillin|amoxicillin|antibiotics?|aspirin|ibuprofen|iodine|latex|nickel|plasters?|kiwis?|bananas?|avocados?|strawberr(?:y|ies)|citrus|tomato(?:es)?|peach(?:es)?|coconuts?|mustard|celery|lupin|garlic|onions?|mushrooms?|peas?|beans?|lentils?|chickpeas?|sulphites?|sulfites?|bees?|wasps?|insects?|stings?|pollen|dust|cats?|dogs?|perfumes?|fragrances?'
const CANNOT = "(?:can(?:no|'| no)t|unable to)"
const CANNOT_EAT = `\\b(?:${CANNOT} (?:\\w+ )?(?:eat|have|take|drink|tolerate)|(?:do|does)(?:n't| not) eat)`
const MAKES_ILL = 'makes? (?:\\w+ ){1,2}(?:sick|ill|unwell)'
const ALLERGY_TALK = rx(`\\b(?:allerg(?:y|ies|ic)|intoleran(?:ces?|t))\\b|${CANNOT_EAT}\\b|\\b${MAKES_ILL}\\b`)
const HAS_OTHER_ALLERGEN = rx(`\\b(?:${OTHER_ALLERGEN})\\b`)

// An age from 0 to 7. AGES also accepts a list that has one in it, such as "9 and 6".
const NUMBER = '(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[a-z]+teen)'
const YOUNG = '(?<!(?:twen|thir|for|fif|six|seven|eigh|nine)ty[ -])\\b(?:[0-7]|zero|one|two|three|four|five|six|seven)'
const AGES = `(?:${NUMBER}(?:${JOIN}|/| & |-| to ))*${YOUNG}\\b`
const YEARS_OLD = '[ -]?(?:(?:years?|yrs?)[ -]?old|yo\\b)'
const KIN =
  "\\b(?:(?:grand)?(?:sons?|daughters?|child|children)|kids?|boys?|girls?|twins|nephews?|nieces?|little ones?|youngest|eldest|oldest)(?:'? \\w+)?"
// After "is" or "aged" a number is an age unless it counts something. After a comma or a bracket it is
// an age only when the phrase ends there or a verb follows, so "the kids, 2 massages" is not one.
const NOT_COUNTED =
  '(?![ -](?:adults?|people|guests?|parents?|nights?|days?|of|is|rooms?|places|am|pm|jan(?:uary)?)\\b)'
const AGE_ENDS = '(?!\\),? aged?\\b)(?=\\s*(?:$|[,.;!?)\\n]|(?:and|or|would|will|wants?|loves?|can)\\b))'
const CHILD = [
  `${YOUNG}(?:${JOIN}${NUMBER})*${YEARS_OLD}`,
  `\\bage[ds]? ${AGES}${NOT_COUNTED}`,
  `${KIN}(?: is| are|'s)(?: (?:both|only|just))? ${AGES}${NOT_COUNTED}`,
  `${KIN}[ ,:(-]+${AGES}${AGE_ENDS}`,
  `${KIN} under (?:${YOUNG}|8|eight)\\b`,
  '\\b(?:toddler|infant)s?\\b',
  '(?<!expecting |having )\\b(?:a|our|my|the) (?:\\w+ )?baby\\b(?! (?:shower|moon))',
  `\\b${NUMBER}[ -]months?[ -]old`,
].join('|')

// ponytail: keyword match, so "no nut allergy" still trips it. That fails safe. Use the property
// system's structured allergy field when one exists.
const CONDITIONS: Record<Exclude<Condition, typeof healthMatter>, RegExp> = {
  pregnancy:
    /\bpregnan|\btrimester|\b(weeks|months) along\b|\b(expecting|having) ((a|our|my|another) (\w+ )?)?(baby|child|twins|triplets)\b|\bexpecting(?=\s*($|[.,;!?\n]|(and|but|so|in)\b))|\b(I'm|I am|she's|she is|wife is|partner is) due (in|on) (?!on\b|at\b)/i,
  'nut allergy': rx(`\\b(?:${NUT})\\b`),
  'shellfish allergy': rx(
    `\\b(?:${SHELLFISH})\\b|${ALLERGIC_TO}(?:[\\w-]+${JOIN})*(?:all )?${FISH}\\b|\\b${FISH}(?:${JOIN}\\w+)*${ALLERGY}|\\b${FISH} ${MAKES_ILL}\\b|${CANNOT_EAT} (?:any )?${FISH}\\b`,
  ),
  'vegan or vegetarian': /\b(vegan|vegetarian|plant-based)s?\b/i,
  'limited mobility': rx(
    `\\b(?:wheelchair|crutches|limited mobility|${CANNOT} (?:manage|climb|(?:do|use) (?:\\w+ ){0,2}(?:stairs|steps))|(?:trouble|difficulty|problems?|struggl(?:es?|ing)) (?:with|on|climbing|using|managing) (?:the )?(?:stairs|steps)|(?:use|uses|using|with|needs?) (?:(?:a|my|his|her|their) )?(?:walker|walking frame|walking stick|cane))\\b`,
  ),
  'cannot swim': rx(
    `\\b(?:${CANNOT} swim|(?:none|neither) of us can swim|never learn(?:ed|t) (?:how )?to swim|non-?swimmers?|(?:do|does)(?: not|n't) swim|not (?:an? )?(?:\\w+ )?swimmers?|(?:weak|poor) swimmers?)\\b`,
  ),
  'child under 8': rx(CHILD),
}

// The fail-safe: health wording that no condition above explains goes to a person.
const BODY_PART = '(?:bone|limb|arm|leg|wrist|ankle|foot|hand|finger|toe|hip|knee|elbow|shoulder|collarbone|rib)s?'
const HEALTH = rx(
  `\\b(?:${[
    'allerg(?:y|ies|ic)|intoleran(?:ces?|t)|anaphyla\\w*|epi-?pens?|co?eliac|gluten',
    'asthma\\w*|diabet(?:es|ics?)|epilep(?:sy|tic)|seizures?|migraines?|vertigo|faint(?:ing|ed)|cancer|chemotherapy',
    'heart[\\s-](?:attack|condition|disease|problem)s?|weak\\sheart|pacemaker|strokes?|blood[\\s-](?:pressure|thinners?)',
    'surger(?:y|ies)|operated\\son|(?:an|my|his|her|recent)\\soperation|bypass|recovering\\sfrom',
    `slipped\\sdis[ck]s?|back\\s(?:pain|problem)s?|bad\\s(?:back|${BODY_PART})|${BODY_PART}\\sreplacements?`,
    `(?:broke|broken|fractured)\\s(?:(?:a|my|his|her|their|our|left|right)\\s)*${BODY_PART}|${BODY_PART}\\s(?:is|are)\\s(?:broken|fractured)`,
    'medications?|medical(?:ly)?|doctors?|health\\s(?:condition|problem|issue)s?|disabled|disabilit(?:y|ies)',
  ].join('|')})\\b`,
)
// "No allergies", unless an exception follows.
const DENIED =
  '(?:(?:known|food|dietary) )*(?:allerg(?:y|ies)|intolerances?|(?:medical|health) conditions|dietary (?:requirements|needs))'
const NO_HEALTH_MATTER = rx(
  `\\b(?:no|none of us (?:has|have)(?: any)?|(?:do|does)(?:n't| not) have(?: any)?) ${DENIED}(?:,? (?:or|and) (?:any |no )?${DENIED})*(?: to (?:report|declare|mention))?\\b` +
    `(?![\\s,;:(–—-]+(?:(?:to|except|apart|besides|other)\\b|(?:just|only|but) (?:${OTHER_ALLERGEN})\\b)|\\s+but\\b)`,
  'gi',
)
// An allergy is explained only when everything it refers to is a known term. So the words around the
// list must show that it is complete: "egg and walnut allergy" and "allergic to nuts and eggs" are not.
const TERM = `(?:(?:(?:brazil|pine|tree) )?(?:${NUT}|${SHELLFISH}|${FISH})(?: nuts?)?)`
const TERMS = `\\b${TERM}(?:${JOIN}${TERM})*`
const EXPLAINED = rx(
  `(?<!(?:[,/&+]|\\b(?:and|or|plus|also))\\s*(?:(?:a|an|severe|serious|mild|bad|brazil|pine|tree|${NUT})[ -])*)${TERMS}${ALLERGY}\\b` +
    `|${ALLERGIC_TO}(?:all )?${TERMS}(?: in general)?(?=\\s*(?:$|[.!?]|\\n\\s*\\n)|[\\s,–—-]+(?:(?:and|but) )?(?:so|please|can|could|would|will|we|i|is|are|do|does|may|what|which|thanks?)\\b)`,
  'gi',
)
const NEEDS_MANAGER = /\b(refund|compensat\w*|complain\w*|lawyer|legal action|injur\w*|unacceptable)\b/i
const COMMITMENT =
  /\b(complimentary|free of charge|for free|on the house|waived?|discount\w*|refund\w*|upgrad\w*|guarantee\w*)\b|\d+\s?% off/i
// Phrases that state a resort fact, so they need a handbook page behind them.
// ponytail: phrase list, not language understanding. Add patterns as handbook topics grow.
const FACT =
  /\b(nut|shellfish|dairy|gluten|allergen)s?[- ]free\b|\bno (nut|shellfish|almond)\w*|\baged? \d+|\b\d+ and (over|under|older)\b|\b\d+ steps\b|\bno lift\b|\b\d+ minutes\b|\blast (shared )?boat\b|\bswimmers?\b|\bcheck-(in|out) is\b|\b\d{1,2}([:.]\d\d)? ?(am|pm)\b|\b\d{1,2}:\d\d\b|\b\d+ (pools|restaurants|villas|rooms|metres|kilometres|km)\b/i

export function conditions(r: Pick<Request, 'body' | 'notes' | 'ticks'>): Condition[] {
  const text = `${r.body}\n\n${r.notes}`
    .replaceAll('’', "'")
    .replace(/[^\S\n]+/g, ' ')
    .replace(NO_HEALTH_MATTER, ';')
  const known = (Object.keys(CONDITIONS) as (keyof typeof CONDITIONS)[]).filter(
    (k) => (r.ticks as Condition[]).includes(k) || CONDITIONS[k].test(text),
  )
  const unexplained =
    r.ticks.includes(healthMatter) ||
    HEALTH.test(text.replace(EXPLAINED, ';')) ||
    (ALLERGY_TALK.test(text) && HAS_OTHER_ALLERGEN.test(text))
  return unexplained ? [...known, healthMatter] : known
}
export const needsManager = (body: string) => NEEDS_MANAGER.test(body)
export const sentences = (s: string) =>
  s
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean)
export const promiseSentences = (reply: string) => sentences(reply).filter((s) => COMMITMENT.test(s))
export const claimIn = (reply: string, claim: string) => claim.trim() !== '' && reply.includes(claim)
export const unsourced = (d: Pick<Draft, 'reply' | 'sources'>) =>
  sentences(d.reply).filter((s) => FACT.test(s) && !d.sources.some((x) => x.claim.trim() && s.includes(x.claim)))

/** Hides names, contact details, passports, ID numbers and cards. Runs before any text reaches the model. */
export function redact(guest: string, s: string) {
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const names = [guest, ...guest.split(' ')].map(esc)
  const first = guest.split(' ')[0] ?? ''
  // "Rob" for Robert. Case-sensitive, so ordinary words survive.
  const short = first
    .split('')
    .map((_, i) => first.slice(0, i + 1))
    .filter((n) => n.length >= 3)
    .reverse()
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]*\w/g, '[EMAIL]')
    .replace(/\b[A-Z]{1,2}\d{6,9}[A-Z]?\b/gi, '[PASSPORT]')
    .replace(/\+?\d[\d ()-]{7,}\d/g, (m) => {
      const digits = m.replace(/\D/g, '').length
      if (/^\d{4}-\d\d-\d\d$/.test(m)) return m
      return digits >= 13 ? '[CARD]' : digits >= 9 ? '[PHONE]' : m
    })
    .replace(new RegExp(`\\b(${names.join('|')})\\b`, 'gi'), '[GUEST]')
    .replace(new RegExp(`\\b(${short.map(esc).join('|')})\\b`, 'g'), '[GUEST]')
}

export function check(r: Request, d: Draft, ctx: CheckContext): CheckResult[] {
  const out: CheckResult[] = []
  const add = (id: CheckId, label: string, title: string, problems: string[], bad: 'block' | 'ask' = 'block') =>
    out.push({ id, label, title, status: problems.length ? bad : 'pass', problems })
  const known = d.offers.flatMap((o) => {
    const item = extras.get(o.sku)
    return item ? [{ ...o, item }] : []
  })

  const seenLines = new Set<string>()
  add(
    'catalogue',
    'Offers exist and quantities are valid',
    'An offer is not valid',
    d.offers.flatMap((o) => {
      const item = extras.get(o.sku)
      if (!item) return [`"${o.sku}" is not something the resort offers.`]
      const key = `${o.sku} ${o.date}`
      if (seenLines.has(key)) return [`${item.name} is listed twice for the same day.`]
      seenLines.add(key)
      const max = item.unit === 'person' ? r.party : 1
      return o.qty >= 1 && o.qty <= max ? [] : [`${item.name}: quantity must be 1 to ${max}.`]
    }),
  )

  const has = conditions(r)
  add(
    'safety',
    'Safe for this guest',
    'Unsafe for the guest',
    known.flatMap(({ item }) =>
      item.avoid
        .filter((a) => has.includes(a))
        .map(
          (a) =>
            `${item.name} is ruled out: ${a}. ${a === healthMatter ? 'Hand this message to the duty manager' : item.note}.`,
        ),
    ),
  )

  // ISO dates compare as strings, but the format must hold first.
  const inStay = (iso: string) => /^\d{4}-\d\d-\d\d$/.test(iso) && iso >= r.arrive && iso <= r.depart
  const dated = known.filter((o) => inStay(o.date))
  const year = Number(r.arrive.slice(0, 4))
  const mentioned = [...d.reply.matchAll(new RegExp(`\\b(\\d{1,2}) (${monthNames.join('|')})\\b`, 'g'))].map((x) => {
    const month = monthNames.indexOf(x[2] ?? '') + 1
    const y = month === 1 && r.arrive.slice(5, 7) === '12' ? year + 1 : year
    return `${y}-${String(month).padStart(2, '0')}-${(x[1] ?? '').padStart(2, '0')}`
  })
  add('dates', 'Dates fall within the stay', 'A date is wrong', [
    ...known.filter((o) => !inStay(o.date)).map((o) => `${o.item.name} is outside the stay.`),
    ...mentioned.filter((x) => !inStay(x)).map((x) => `The reply mentions ${longDate(x)}, outside the stay.`),
    ...dated
      .filter((o) => !mentioned.includes(o.date))
      .map((o) => `The reply does not give ${longDate(o.date)} for ${o.item.name}.`),
  ])

  if (!ctx.verified && d.offers.length) {
    add(
      'availability',
      'Places are available',
      'Places not verified',
      ['The property system is not answering. This is checked again when it does.'],
      'ask',
    )
  } else {
    add(
      'availability',
      'Places are available',
      'No places left',
      dated.flatMap((o) => {
        const left = ctx.left(o.sku, o.date) ?? 0
        return o.qty > left ? [`${o.item.name} on ${longDate(o.date)}: ${o.qty} needed, ${left} left.`] : []
      }),
    )
  }

  // ponytail: reads "$" amounts only. Add a currency parser when there is a second currency.
  const allowed = new Set([total(known), ...known.flatMap((o) => [o.item.price, o.item.price * o.qty])])
  const lower = d.reply.toLowerCase()
  add('prices', 'Reply matches the offers', 'Reply does not match offers', [
    ...[...d.reply.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)/g)]
      .filter((x) => !allowed.has(Number((x[1] ?? '').replace(/,/g, ''))))
      .map((x) => `$${x[1]} does not match the offers. The total is $${total(known)}.`),
    ...catalogue
      .filter((c) => lower.includes(c.name.toLowerCase()) && !known.some((o) => o.sku === c.sku))
      .map((c) => `The reply mentions ${c.name}, which is not in the offers.`),
    ...known
      .filter((o) => !lower.includes(o.item.name.toLowerCase()))
      .map((o) => `The reply does not mention ${o.item.name}.`),
    ...(d.reply.trim() ? [] : ['The reply is empty.']),
  ])

  const readable = redact(r.guest, r.body)
  add(
    'evidence',
    'Needs are quoted from the message',
    'A need is not in the message',
    d.needs
      .filter((n) => !n.quote.trim() || !readable.includes(n.quote))
      .map((n) => `"${n.quote}" is not in the guest's message.`),
  )

  add('sources', 'Sources are real handbook pages', 'Source not found', [
    ...d.sources.flatMap((s) => {
      if (!claimIn(d.reply, s.claim)) return [`"${s.claim}" has a source but is not in the reply.`]
      const page = ctx.opened.get(s.page)
      if (!page) return [`Page ${s.page} was not opened for this reply.`]
      return s.quote.trim() && page.body.includes(s.quote) ? [] : [`${page.title} does not contain "${s.quote}".`]
    }),
    ...unsourced(d).map((s) => `"${s}" states a resort fact with no handbook page.`),
  ])

  const manager = needsManager(r.body)
  add('manager', 'Sent to the right person', 'Needs the duty manager', [
    ...(manager || d.escalate ? ['The duty manager answers this one.'] : []),
    ...((manager || d.escalate) && d.offers.length ? ['Do not sell to a guest with an open complaint.'] : []),
  ])

  add(
    'promises',
    'No unapproved promises',
    'Unapproved promise',
    promiseSentences(d.reply)
      .filter((s) => !ctx.authorised.includes(s))
      .map((s) => `The reply says "${s.match(COMMITMENT)?.[0]}". Only the duty manager can authorise this.`),
    'ask',
  )
  return out
}
