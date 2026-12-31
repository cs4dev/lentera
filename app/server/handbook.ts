// The fictional resort handbook. Facts follow docs/resort.md. Loaded into Postgres and searched there.
export const handbook: { page: number; title: string; body: string }[] = [
  {
    page: 1,
    title: 'Arrival and boat times',
    body: `Guests fly to Senjara Airport. A car takes 25 minutes to Port Maris jetty, then the boat takes 35 minutes to the island.

The shared boat is included in every stay. It makes five crossings a day. The last shared boat leaves Port Maris at 18:30.

Ask every guest for a flight number so that the jetty team can meet them.`,
  },
  {
    page: 2,
    title: 'Late arrivals and missed boats',
    body: `A guest who lands too late for the 18:30 shared boat needs a private boat transfer.

Pregnant guests cannot use the private boat. If a pregnant guest arrives late, a person must decide what to offer. Pass the message to the duty manager.

If a flight is delayed, move the boat place at no charge.`,
  },
  {
    page: 3,
    title: 'Check-in, check-out and late check-out',
    body: `Check-in is from 15:00. Check-out is by 11:00.

Late check-out depends on the next arrival. The front desk confirms it the day before departure. Only the duty manager may offer it free of charge.

Guests with an evening flight may use the pool, showers and luggage room after check-out.`,
  },
  {
    page: 4,
    title: 'Room types and who they suit',
    body: `Garden rooms and pool villas sleep two. Two-bedroom suites sleep five and suit families. Cliff villas sleep four.

The treehouse is for adults only, because its bridge has low rails. The Lighthouse Residence sleeps eight.

Pool villas have a private pool and a daybed. Overwater villas have steps into the lagoon.`,
  },
  {
    page: 5,
    title: "Children, age limits and the kids' club",
    body: `The kids' club is included and takes children aged 4 to 12, from 09:00 to 17:00.

Private babysitting is for babies of 6 months and older. Book it a day ahead.

Children under 16 may not use the spring-water bathing circuit.`,
  },
  {
    page: 6,
    title: 'Activities, ages and swimming ability',
    body: `Mangrove planting: children aged 8 and over are welcome with an adult. Boots and gloves are provided, and it takes two hours.

Guided reef snorkel: swimmers aged 8 and over. Guests who cannot swim may not join, even with a life vest.

Night kayaking is for guests aged 12 and over.`,
  },
  {
    page: 7,
    title: 'Kitchens and allergens',
    body: `The garden kitchen handles no nuts and no shellfish. Dishes served at the garden dinner come from this kitchen only.

The beach kitchen handles prawns, lobster and tree nuts. Do not promise an allergen-free meal there.

Record every serious allergy on the booking, even when the guest is dining in the garden.`,
  },
  {
    page: 8,
    title: 'Vegan, vegetarian, halal and religious diets',
    body: `Every dish at the garden dinner is vegan. The kitchen can also leave out onion and garlic.

The beach dinner is a set seafood menu and cannot be made vegan or vegetarian.

Halal meals are available at Rempah with a day's notice.`,
  },
  {
    page: 9,
    title: 'Spa treatments and oils',
    body: `The couples oil ritual uses sweet almond oil, which is a tree nut. Never offer it to a guest with a nut allergy.

The herbal compress for two uses warm rice and lemongrass. It contains no nut oils.

Deep tissue massage uses firm pressure for 75 minutes. It is not suitable after recent surgery.`,
  },
  {
    page: 10,
    title: 'Pregnancy guidance',
    body: `The prenatal massage is designed for pregnant guests after the first 12 weeks. Ask the guest to check with a doctor before travelling.

Do not offer other massages, the hot pool, diving or the private boat to a pregnant guest.

The airport car has seat belts suited to pregnancy.`,
  },
  {
    page: 11,
    title: 'Accessibility and the lighthouse steps',
    body: `The lighthouse has 112 steps and no lift. Never offer the lighthouse dinner to a guest who cannot manage stairs.

Garden rooms are step-free. The main path is flat and lit at night.

The jetty has a ramp. Tell the boat crew in advance if a guest uses a wheelchair.`,
  },
  {
    page: 12,
    title: 'Medical care and the island nurse',
    body: `A nurse is on the island day and night. The nearest hospital is in Port Maris, 35 minutes away by boat.

Staff may not give medical advice. Offer to connect the guest with the nurse.`,
  },
  {
    page: 13,
    title: 'Weather and cancelled trips',
    body: `The dry season runs from December to April. The sea is rougher from June to September.

If the captain cancels a boat or reef trip, the guest may move it or cancel without charge.`,
  },
  {
    page: 14,
    title: 'Reef, turtle and mangrove rules',
    body: `Guests must not touch coral, turtles or nests. Use only the reef-safe sunscreen in the villas.

Never promise a turtle sighting or glowing water. They depend on nature.

Each planted mangrove is tagged with a number, not a guest name.`,
  },
  {
    page: 15,
    title: 'Celebrations and proposals',
    body: `Tell the villa host about birthdays, honeymoons and anniversaries. The host leaves a handwritten card.

A shoreline proposal set-up needs a day's notice. A vow renewal needs 7 days' notice.`,
  },
  {
    page: 16,
    title: 'Changes, cancellations and refunds',
    body: `Extras can be moved or cancelled without charge until 24 hours before they start.

Refunds for a past stay are decided by the duty manager, who calls the guest in person.`,
  },
  {
    page: 17,
    title: 'What only the duty manager may promise',
    body: `Only the duty manager may promise free items, discounts, upgrades, refunds or free late check-out.

Reservations may say that they have asked. They may not say that it is arranged.`,
  },
  {
    page: 18,
    title: 'Guest privacy and card details',
    body: `Never ask for card or passport numbers in a message. Guests settle extras at the resort.

If a guest sends card details, ask them not to, and do not repeat the number.`,
  },
  {
    page: 19,
    title: 'Pets, drones and smoking',
    body: `Pets cannot travel to the island, because of the nesting turtles. Assistance dogs are welcome.

Drones need written permission. Smoking is allowed only at the marked beach shelter.`,
  },
  {
    page: 20,
    title: 'Payment, tax and tipping',
    body: `Prices are in US dollars and include tax and service. Tipping is never expected.

Guests pay for extras at check-out, by card or bank transfer.`,
  },
]
