# Lentera

Lentera helps a resort's reservations team answer guests before they arrive. AI drafts the reply and suggests paid extras, plain code checks the draft, and a person approves it. Approving holds real, limited places.

This is a demo. The resort, its guests and its prices are fictional, and the photos are AI-generated. It is not affiliated with any hotel group. No email is sent and nothing is charged.

**Live demo:** [lentera.cs4dev.io](https://lentera.cs4dev.io). No password. Everyone shares one demo: a sample message returns to its original state after 30 idle minutes, and everything resets at 04:00 Singapore time.

![A draft blocked because it offers almond oil to a guest with a nut allergy](docs/screens/blocked.jpg)

*The draft reads well, but it offers an almond-oil treatment to a guest with a nut allergy. The checks catch it, and approval stays locked.*

## What it does

- **Guest requests:** guests write in their own words and tick anything the team should know, such as an allergy or a pregnancy.
- **AI drafts:** Claude reads the message, looks up extras, free places and the resort handbook, then writes the reply. Every resort fact links to its handbook page.
- **Nine checks:** plain code looks for unsafe offers, wrong prices or dates, missing sources and unapproved promises. No AI model is involved, and the server runs them again on every approval.
- **Holds:** approving takes the places for 24 hours. The guest confirms or declines.
- **Duty manager:** complaints, and anything free or discounted, go to a person who can decide.
- **Product owner:** sees what the checks caught, confirmed revenue and draft quality, and can pause the AI.

There are four roles, and none needs a password.

<img src="docs/screens/guest.jpg" width="300" alt="The guest page on a phone, with tick boxes for allergies and health needs">

## Can two guests get the last place?

No. One conditional database update takes a place, and a database rule refuses anything over capacity. The product owner can test it: 100 approvals are sent at once for one place, through the same code the inbox uses.

![The result: one place held, 99 approvals refused, none overbooked](docs/screens/race.jpg)

## Run it

With only [Docker](https://www.docker.com) installed:

```sh
cp -n .env.example .env
docker compose up -d --build --wait
```

Open http://127.0.0.1:4310. Stop it with `docker compose stop`.

To work on the code, you also need [Bun](https://bun.sh) 1.3 or later and [pnpm](https://pnpm.io) 9:

```sh
docker compose stop api web   # only one server may use the database
bash scripts/init.sh          # .env, packages, database
pnpm dev                      # http://127.0.0.1:4310
```

`pnpm dev` restarts when server or shared code changes. After a change in `app/client`, run `pnpm build` in a second terminal and refresh the browser.

### Turn on live AI drafts

Drafts are scripted by default: no AI model is called and nothing costs money. For live drafts, put a [Claude API key](https://platform.claude.com/settings/keys) in `ANTHROPIC_API_KEY` in `.env`, set `LIVE=1`, and start it again.

Each live draft costs a small amount. `DRAFT_CAP` limits them to 50 a day, and scripted drafts take over after that.

## Try this

1. **As a guest:** open Maya, send the suggested request, then choose "Answer it as the reservations associate". Draft it, approve it, and go back to Maya to confirm.
2. **As the reservations associate:** open each sample message and press "Draft with AI". The scripted drafts contain deliberate mistakes:
   - *Honeymoon, a massage together?* offers almond oil to a guest with a nut allergy.
   - *Boat transfer and a vegan dinner* gives a total that is $15 short.
   - *Anniversary, and a late check-out* promises something free.
3. **What the AI reads:** open *Deep tissue massage + card details* and choose "Show what the AI reads". The card number is hidden. The message also tries to give the AI instructions.
4. **As the product owner:** pause the AI, make the property system time out, then send 100 approvals at one place.

## Built with

React, TanStack Query, tRPC, Hono, Bun, PostgreSQL, and Tailwind CSS with Preline UI. Live drafts use Claude Sonnet 5.6.

In containers, Caddy serves the pages and passes API calls to the Bun server.

| Path | What it holds |
|---|---|
| `app/shared/checks.ts` | The nine checks |
| `app/server/desk.ts` | Messages, approvals, holds and decisions |
| `app/server/draft.ts` | Live and scripted drafting |
| `app/server/handbook.ts` | The resort handbook and its search |
| `app/server/reservations.ts` | Two reservation services behind one interface, with a controlled switch |
| `app/client/` | The screens, one file per role |
| `docs/resort.md` | The fictional resort: rooms, extras and rules |
| `SPEC.md` | What it must do, criterion by criterion |

## Test it

```sh
pnpm typecheck && pnpm lint
pnpm build && pnpm test       # needs the database: docker compose up -d --wait db
LIVE=1 pnpm eval              # optional: scores live drafts, costs money
```

On 31 December 2026, three live runs passed 7, 5 and 7 of the 7 sample messages. The checks caught both failures. Seven samples show the method; they are too few to say how accurate the model is.

## Good to know

- **The checks match phrases, not meaning.** They lean towards blocking, but can miss a spelling mistake, another language or an unlisted condition. The tick boxes are exact, but optional. A person must still read every message.
- **Only the guest's own name is hidden from the AI**, along with phone numbers, emails, passports and card numbers. Other people's names in a message are not.
- **Anyone can open any role**, so never put real data in it.
- **It runs as one server process.**

Real use would need staff sign-in, a real property system, email, and a larger set of test messages.

## License

[MIT](LICENSE)
