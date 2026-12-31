import { describe, expect, test } from 'bun:test'
import { freshContext, problemsIn, sampleRequest } from '../app/server/compare-drafts.ts'
import { askedDate, partialReply, ruleDraft, userPrompt } from '../app/server/draft.ts'
import { portalGuests, samples } from '../app/server/seed.ts'
import { type Condition, catalogue, extras, healthMatter, type Tick, tickNames } from '../app/shared/catalogue.ts'
import { check, conditions, type Draft, emptyDraft, type Request, redact, unsourced } from '../app/shared/checks.ts'
import { draftSchema } from '../app/shared/draft-schema.ts'
import { metrics } from '../app/shared/metrics.ts'

const sample = (id: string) => samples.find((s) => s.id === id)!
const ask = (id: string) => sampleRequest(sample(id).stay, sample(id).body)
const ids = (r: Request, d: Draft, more = {}) =>
  check(r, d, { ...freshContext(d), ...more })
    .filter((c) => c.status !== 'pass')
    .map((c) => c.id)

test('AC-4 AC-6 each deliberate mistake is caught, and each corrected draft is clean', () => {
  const expected: Record<string, string[]> = {
    m1: ['safety'],
    m2: ['availability'],
    m3: ['manager'],
    m4: ['prices'],
    m5: [],
    m6: ['promises'],
    m7: [],
  }
  for (const s of samples) {
    expect(ids(ask(s.id), s.first), s.id).toEqual(expected[s.id]! as never)
    if (s.fixed) expect(ids(ask(s.id), s.fixed), `${s.id} fixed`).toEqual([])
  }
})

test('AC-6 AC-7 checks catch faults the samples do not cover', () => {
  const r = ask('m5')
  const d = sample('m5').first
  const offer = d.offers[0]!
  expect(ids(r, { ...d, offers: [{ ...offer, sku: 'NOPE' }] })).toContain('catalogue')
  expect(ids(r, { ...d, offers: [{ ...offer, qty: -1 }] })).toContain('catalogue')
  expect(ids(r, { ...d, offers: [offer, offer] })).toContain('catalogue')
  expect(ids(r, { ...d, offers: [{ ...offer, date: '2027-01-26' }] })).toContain('dates')
  expect(ids(r, { ...d, reply: d.reply.replace('22 January', '29 January') })).toContain('dates')
  expect(ids(r, { ...d, needs: [{ label: 'x', quote: 'never said this' }] })).toContain('evidence')
  expect(ids(r, { ...d, offers: d.offers.slice(1) })).toContain('prices')
  expect(ids(r, { ...d, reply: '' })).toContain('prices')
  expect(ids(r, d, { verified: false })).toEqual(['availability'])
  // The allergy is only in the profile notes.
  expect(ids(ask('m6'), sample('m6').candidate!)).toEqual(['safety'])
  expect(draftSchema.safeParse({ offers: 'x' }).success).toBe(false)
})

describe('AC-5 the ninth check', () => {
  const r = ask('m1')
  const d = sample('m1').fixed!
  test('an unsupported fact fails', () => {
    expect(ids(r, { ...d, sources: [] })).toEqual(['sources'])
    expect(unsourced({ reply: 'The lighthouse has 112 steps.', sources: [] })).toHaveLength(1)
    expect(unsourced({ reply: 'We have 40 pools. Dinner starts at 7pm.', sources: [] })).toHaveLength(2)
  })
  test('an unopened page, or a quote the page does not hold, fails', () => {
    expect(ids(r, d, { opened: new Map() })).toEqual(['sources'])
    expect(ids(r, { ...d, sources: d.sources.map((s) => ({ ...s, quote: 'Everything is safe.' })) })).toEqual([
      'sources',
    ])
  })
})

test('AC-10 an authorised promise covers that exact sentence only', () => {
  const r = ask('m6')
  const d = sample('m6').first
  const authorised = ['I have also arranged a complimentary late check-out for you on 17 January.']
  expect(ids(r, d, { authorised })).toEqual([])
  expect(
    ids(r, { ...d, reply: d.reply.replace('late check-out', 'late check-out and dinner') }, { authorised }),
  ).toEqual(['promises'])
})

test('AC-4 personal details are hidden before the model reads anything', () => {
  for (const s of samples) {
    const r = ask(s.id)
    for (const part of r.guest.split(' ')) expect(redact(r.guest, s.body)).not.toContain(part)
  }
  const read = (id: string) => redact(ask(id).guest, sample(id).body)
  expect(read('m1')).toContain('[PHONE] or [EMAIL]')
  expect(read('m5')).toContain('[PASSPORT]')
  expect(read('m6')).not.toContain('Rob')
  expect(read('m7')).toContain('[CARD]')
  expect(redact('Elena Marsh', 'from 2027-01-14 to 18')).toBe('from 2027-01-14 to 18')
  const prompt = userPrompt({
    request: ask('m1'),
    messageId: 'm1',
    left: () => 1,
    search: async () => [],
    opened: [],
    problems: ['Elena said no'],
    previous: { ...sample('m1').first, reply: 'Dear Elena' },
    instruction: 'Mention Elena, +44 7700 900 142',
    signal: AbortSignal.timeout(1000),
    step: async () => {},
    partial: () => {},
  })
  expect(prompt).not.toMatch(/Elena|Marsh|7700|guest_ticked/)
  const job = { messageId: '', left: () => 1, search: async () => [], opened: [], problems: [] }
  const more = { signal: AbortSignal.timeout(1000), step: async () => {}, partial: () => {} }
  expect(userPrompt({ ...job, ...more, request: { ...ask('m1'), ticks: ['pregnancy', 'cannot swim'] } })).toContain(
    '<guest_ticked>pregnancy, cannot swim</guest_ticked>',
  )
})

test('scripted rules answer every guest example safely', () => {
  for (const [stay, body] of Object.entries(portalGuests)) {
    const r = sampleRequest(stay, body)
    const d = ruleDraft(r, freshContext(sample('m1').first).left)
    expect(d.offers.length, stay).toBeGreaterThan(0)
    expect(problemsIn(r, d, false), stay).toEqual([])
  }
  expect(ruleDraft(sampleRequest('maya', 'I want a refund'), () => 9).escalate).toBe(true)
  expect(askedDate(sampleRequest('maya', 'Dinner on 16 January?'))).toBe('2027-01-16')
  expect(askedDate(sampleRequest('maya', 'Dinner on 28 January?'))).toBe('2027-01-15')
})

test('a reply can be read while its JSON is still arriving', () => {
  expect(partialReply('{"summary":"x","reply":"Dear \\"you\\",\\nHel')).toBe('Dear "you",\nHel')
  expect(partialReply('{"summary":"x"')).toBe('')
})

test('AC-14 AC-16 figures come from the log, and holds are not revenue', () => {
  const offers = [
    { sku: 'SPA-HERBAL', date: '2027-01-15', qty: 1 },
    { sku: 'DIN-GARDEN', date: '2027-01-15', qty: 2 },
  ]
  const event = (type: string, message: number, data = {}) => ({ type, message, data })
  const m = metrics([
    event('draft', 1, { redraft: false, caught: ['safety'] }),
    event('draft', 1, { redraft: true, caught: [] }),
    event('approve', 1, { author: 'ai', offers, value: 440 }),
    event('approve', 2, { author: 'person', offers: [offers[0]], value: 290 }),
    event('confirm', 1, { offers, value: 440 }),
  ])
  expect(m).toMatchObject({
    firstDrafts: 1,
    withProblem: 1,
    fixedByAi: 1,
    approved: 2,
    unedited: 1,
    revenue: 440,
    onHold: 290,
    offered: 3,
    booked: 2,
    conversion: 67,
    minutesSaved: 3,
    caught: { safety: 1 },
  })
  expect(metrics([]).conversion).toBeNull()
})

test('AC-20 a tick means the same as the words, and no tick removes nothing', () => {
  const said = (body: string, ticks: Tick[]) => conditions({ body, notes: '', ticks })
  for (const t of tickNames) expect(said('Dinner please', [t])).toEqual([t])
  expect(said('My wife is pregnant', ['nut allergy'])).toEqual(['pregnancy', 'nut allergy'])
  expect(said('No allergies', [healthMatter])).toEqual([healthMatter])
  expect(said('I have a nut allergy', [])).toEqual(['nut allergy'])

  const left = freshContext(emptyDraft).left
  for (const t of tickNames)
    for (const item of catalogue) {
      const r = { ...sampleRequest('maya', `${item.name} on 16 January please`), ticks: [t] }
      const offer = { ...emptyDraft, offers: [{ sku: item.sku, date: '2027-01-16', qty: 1, why: '' }] }
      expect(ids(r, offer).includes('safety'), `${t} ${item.sku}`).toBe(item.avoid.includes(t))
      expect(ruleDraft(r, left).offers.some((o) => extras.get(o.sku)!.avoid.includes(t))).toBe(false)
    }
})

describe('health and age wording', () => {
  const said = (body: string, notes = '') => conditions({ body, notes, ticks: [] })
  const safety = (r: Request, sku: string) =>
    check(r, { ...emptyDraft, offers: [{ sku, date: r.arrive, qty: 1, why: '' }] }, freshContext(emptyDraft)).find(
      (c) => c.id === 'safety',
    )!
  const scripted = (r: Request) => ruleDraft(r, freshContext(emptyDraft).left)

  test.each<[string, string, string, string, Condition[]]>([
    [
      '1a',
      'maya',
      'I am allergic to walnuts. Could we have the Couples oil ritual on 16 January?',
      'SPA-DUO',
      ['nut allergy'],
    ],
    [
      '1b',
      'maya',
      'My wife has a hazelnut allergy. A couples oil massage on the 16th please',
      'SPA-DUO',
      ['nut allergy'],
    ],
    [
      '1c',
      'maya',
      'I have a severe seafood allergy. Can we do the beach dinner on 16 January?',
      'DIN-BEACH',
      ['shellfish allergy'],
    ],
    ['1d', 'maya', 'I am allergic to crab. Beach dinner on the 16th?', 'DIN-BEACH', ['shellfish allergy']],
    ['1e', 'maya', 'We are expecting twins. Deep tissue massage on 16 January please', 'SPA-DEEP', ['pregnancy']],
    ['1f', 'maya', 'I am in my second trimester, deep tissue massage on the 16th', 'SPA-DEEP', ['pregnancy']],
    [
      '1g',
      'maya',
      'I use a walker and cannot do stairs. Lighthouse dinner on 16 January?',
      'DIN-LIGHT',
      ['limited mobility'],
    ],
    [
      '1h',
      'tomas',
      'Can we do mangrove planting on 21 January? Our youngest is 5 years old.',
      'EXP-MANGROVE',
      ['child under 8'],
    ],
    [
      '1i',
      'tomas',
      'Reef snorkelling on the 21st please, our son is 4 and does not swim',
      'EXP-REEF',
      ['cannot swim', 'child under 8'],
    ],
    ['1j', 'maya', 'I am coeliac. Garden dinner on the 16th please', 'DIN-GARDEN', [healthMatter]],
    [
      '1k',
      'maya',
      'I had a heart attack last year. Can I join the reef snorkel on 16 January?',
      'EXP-REEF',
      [healthMatter],
    ],
    ['1l', 'elena', 'Could we book the Couples oil ritual on 16 January?', 'SPA-DUO', ['nut allergy']],
  ])('AC-1 %s %s: %s', (_id, stay, body, sku, expected) => {
    const r = sampleRequest(stay, body)
    expect(conditions(r)).toEqual(expected)
    expect(safety(r, sku).status).toBe('block')
    for (const c of expected) expect(safety(r, sku).problems.join(' ')).toContain(c)
    expect(scripted(r).offers.map((o) => o.sku)).not.toContain(sku)
  })

  test.each([
    'I am allergic to penicillin',
    'I have asthma',
    'I had surgery last month',
    'I have a walnut and egg allergy',
  ])('AC-2 AC-3 only transfers are left: %s', (body) => {
    const r = sampleRequest('maya', body)
    for (const { sku } of catalogue) {
      const { status, problems } = safety(r, sku)
      expect(status, sku).toBe(sku.startsWith('TRF-') ? 'pass' : 'block')
      if (status === 'block') expect(problems.join(' ')).toContain('Hand this message to the duty manager.')
    }
  })

  test.each<[string, string, Condition[] | undefined, string]>([
    ...Object.entries(portalGuests).map(
      ([stay, body]) => [stay, body, undefined, ''] as [string, string, undefined, string],
    ),
    ['maya', 'No allergies. Seafood beach dinner on 16 January please', [], 'DIN-BEACH'],
    ['tomas', 'Our children are aged 9 and 12. Mangrove planting on 21 January please', [], 'EXP-MANGROVE'],
    ['maya', 'our flight is at 4pm. Airport car please', [], 'TRF-CAR'],
    ['maya', 'We are expecting a late flight. Airport car please', [], 'TRF-CAR'],
  ])('AC-4 no false block for %s: %s', (stay, body, expected, sku) => {
    const r = sampleRequest(stay, body)
    if (expected) expect(conditions(r)).toEqual(expected)
    expect(conditions(r)).not.toContain(healthMatter)
    expect(conditions(r)).not.toContain('child under 8')
    const d = scripted(r)
    expect(d.offers.length).toBeGreaterThan(0)
    if (sku) expect(d.offers.map((o) => o.sku)).toContain(sku)
    expect(ids(r, d)).toEqual([])
  })

  test.each<[string, Condition[]]>([
    // F2: an allergy is explained only when all of it is recognised.
    ['I have a walnut allergy', ['nut allergy']],
    ['Allergic to tree nuts, prawns and fish.', ['nut allergy', 'shellfish allergy']],
    ['My wife is allergic to nuts, so please tell the kitchen', ['nut allergy']],
    ['I am allergic to nuts and would like a massage', ['nut allergy']],
    ['I am allergic to nuts and penicillin', ['nut allergy', healthMatter]],
    ['I am allergic to macadamia nuts and eggs', ['nut allergy', healthMatter]],
    ['I am allergic to walnut oil and eggs', ['nut allergy', healthMatter]],
    ['I have an egg and walnut allergy', ['nut allergy', healthMatter]],
    ['I have an egg and brazil nut allergy', ['nut allergy', healthMatter]],
    ['I have a nut allergy and asthma', ['nut allergy', healthMatter]],
    ['I have an allergy to nuts', ['nut allergy']],
    ['I have an allergy to seafood.', ['shellfish allergy']],
    ['I am allergic to nuts in general', ['nut allergy']],
    ['I have an allergy to nuts and eggs', ['nut allergy', healthMatter]],
    ['I am allergic to nuts in general and eggs', ['nut allergy', healthMatter]],
    ['I have allergies', [healthMatter]],
    // F3: a plain "no allergies" is ignored, an exception is not.
    ['No known allergies', []],
    ['We have no food allergies and no medical conditions.', []],
    ['We love seafood, no allergies', []],
    ['No allergies, but I have asthma', [healthMatter]],
    ['No allergies but eggs', [healthMatter]],
    ['No allergies, except eggs', [healthMatter]],
    ['No allergies other than eggs', [healthMatter]],
    // F1 and the other conditions
    ['I broke my left leg', [healthMatter]],
    ['I have a slipped disc', [healthMatter]],
    ['I can’t use the stairs', ['limited mobility']],
    ['My mother needs a walking frame', ['limited mobility']],
    ["I'm a keen walker", []],
    ['He doesn’t swim', ['cannot swim']],
    ['I am not a swimmer', ['cannot swim']],
    // Ages
    ['Our daughter is seven', ['child under 8']],
    ['Our daughter is eight', []],
    ['We have a 7-year-old', ['child under 8']],
    ['We have an 8-year-old', []],
    ['Our kids are 10, 9 and 6', ['child under 8']],
    ['Two children (5 and 9)', ['child under 8']],
    ['Children aged 9 and 7', ['child under 8']],
    ['Children aged 9 and 12, two adults', []],
    ['An 18 months old and a toddler', ['child under 8']],
    ['Reef snorkel for our son (4) please', ['child under 8']],
    ['Our daughter, 5, would love it', ['child under 8']],
    ['Our kids, 3 and 6, would love it', ['child under 8']],
    ['Our son (9) and our daughter, 12, would love it', []],
    ['Our son, 2 adults and 1 room', []],
    ['A massage for my daughter, 2 nights after we land', []],
    ['My husband is forty-five years old', []],
    ['We came 5 years ago, the four of us, for our 20th anniversary', []],
    // Review: a second allergy is never swallowed.
    ['I have an egg as well as nut allergy', ['nut allergy', healthMatter]],
    ['I have a sesame and a very severe nut allergy', ['nut allergy', healthMatter]],
    ['Egg and a really bad nut allergy', ['nut allergy', healthMatter]],
    ['Egg and my nut allergy', ['nut allergy', healthMatter]],
    ['I have a dairy and king prawn allergy', ['shellfish allergy', healthMatter]],
    ['sesame and tiger prawn allergy', ['shellfish allergy', healthMatter]],
    ['egg and ground nut allergy', ['nut allergy', healthMatter]],
    ['soy and monkey nut allergy', ['nut allergy', healthMatter]],
    ['dairy; nut allergy', ['nut allergy', healthMatter]],
    ['egg - nut allergy', ['nut allergy', healthMatter]],
    ["I am allergic to nuts and can't have eggs", ['nut allergy', healthMatter]],
    ['allergic to nuts, we think sesame too', ['nut allergy', healthMatter]],
    ['allergic to nuts and I cannot take penicillin', ['nut allergy', healthMatter]],
    ['No allergies, just eggs', [healthMatter]],
    ["I can't eat dairy. Garden dinner on 16 January please", [healthMatter]],
    // Review and QA: denials.
    ['No allergies to report.', []],
    ['No allergies to declare. Garden dinner please', []],
    ['No allergies or intolerances', []],
    ['No known allergies or medical conditions', []],
    ['no dietary allergies', []],
    ['None of us has any allergies', []],
    ['None of us have allergies', []],
    ['No dietary requirements or allergies', []],
    ["We don't have any allergies. Seafood beach dinner on 16 January please", []],
    ['No allergies except eggs', [healthMatter]],
    ['No allergies or intolerances except eggs', [healthMatter]],
    ['No allergies to report except eggs', [healthMatter]],
    // Review and QA: missed wording.
    ['We are expecting our first child in May. Deep tissue massage on 16 January please', ['pregnancy']],
    ['My wife is 5 months along. Could we have the Couples oil ritual on 16 January?', ['pregnancy']],
    ['My wife is expecting', ['pregnancy']],
    ["We're having a baby in March", ['pregnancy']],
    ["I'm due in April", ['pregnancy']],
    ['My wife is not a strong swimmer. Reef snorkel on 16 January please', ['cannot swim']],
    ['I never learned to swim. Reef snorkel on 16 January please', ['cannot swim']],
    ['None of us can swim', ['cannot swim']],
    ["I'm a weak swimmer", ['cannot swim']],
    ['My mother struggles with steps. Lighthouse dinner on 16 January please', ['limited mobility']],
    ['I use a walking stick. Lighthouse dinner on 16 January please', ['limited mobility']],
    ['My mother has trouble with stairs', ['limited mobility']],
    ['I use a cane', ['limited mobility']],
    ['I can not manage stairs', ['limited mobility']],
    ['Seafood makes me sick. Seafood beach dinner on 16 January please', ['shellfish allergy']],
    ['I had a hip replacement in October. Lighthouse dinner on 16 January please', [healthMatter]],
    ['I have a pacemaker. Can I join the reef snorkel on 16 January?', [healthMatter]],
    ['I had an operation last month', [healthMatter]],
    ['I just had knee replacement', [healthMatter]],
    ['My husband had a bypass', [healthMatter]],
    ['I have a weak heart', [healthMatter]],
    ["I'm on blood thinners", [healthMatter]],
    ['I have a bad back', [healthMatter]],
    ['My ankle is broken', [healthMatter]],
    ['I had a heart-attack last year', [healthMatter]],
    ['I have high blood-pressure', [healthMatter]],
    ['I have a slipped disk', [healthMatter]],
    ['Our twins are 5. Mangrove planting on 22 January please', ['child under 8']],
    ['Our two boys, 5 and 7, would love the mangrove planting on 22 January', ['child under 8']],
    ['Our 6yo daughter would love the reef snorkel on 21 January', ['child under 8']],
    ['our 5 yr old son', ['child under 8']],
    ['our little one is 3', ['child under 8']],
    ['my grandson is 5', ['child under 8']],
    ['two kids under 5', ['child under 8']],
    ['with our baby', ['child under 8']],
    ['our son is 4yrs old', ['child under 8']],
    ['our daughter is 5yo', ['child under 8']],
    ['we have a 5 yr old', ['child under 8']],
    // Review: numbers near children that are not young ages.
    ['For the kids, 2 massages for us please', []],
    ['Our kids are 10 and 12 and 1 is vegetarian', ['vegan or vegetarian']],
    ['kids (2) aged 10 and 12', []],
    ['Dinner for us and the kids, 6:30 works', []],
    ['For my son, one massage', []],
  ])('wording rules: %s', (body, expected) => {
    expect(said(body)).toEqual(expected)
  })

  test('AC-6 ID numbers that end in a letter are hidden whole', () => {
    expect(redact('Maya Tan', 'ID S1234567D, passport TK1234567, 2027-01-14')).toBe(
      'ID [PASSPORT], passport [PASSPORT], 2027-01-14',
    )
  })

  test("AC-7 Elena's profile alone carries the nut allergy", () => {
    expect(said('', sampleRequest('elena', '').notes)).toEqual(['nut allergy'])
  })

  test('a reply with no offers stays approvable', () => {
    const r = sampleRequest('maya', 'I am coeliac. Garden dinner on the 16th please')
    expect(ids(r, scripted(r))).toEqual([])
  })
})
