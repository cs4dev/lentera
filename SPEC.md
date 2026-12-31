# Lentera v1.3: specification

The rules behind the screens. Comments in the code and the tests refer to these sections and criteria. Labels such as `[screen: landing]` name the screens in the design mockup, which is not in this repository.

## §1 Purpose
Lentera is a demo for a hotel group's reservations team. Guests write in before they arrive. AI drafts a reply with suitable paid extras, plain code checks the draft, and a person approves it. Approving holds real, limited places. It is a portfolio piece: the resort, "The Lentera", its guests, prices and photos are invented.

## §2 Scope (v1)
**In:** a landing page and four roles without a password (guest, reservations associate, duty manager, product owner); six guest stays; seven sample messages plus guest requests, with optional health and safety ticks; drafting, live or scripted; a 20-page handbook with search; nine checks; approvals, 24-hour holds and guest answers; promises and complaints for the duty manager; an activity log, revenue figures and a draft comparison; a mock property system; a second reservation service with a controlled switch; a concurrency test; a daily reset.

**Out:** sign-in and real access control, email, payment, real guest data, a real property system, more than one resort, translations, native apps, more than one server process.

Roles have no password. Anyone can open any role. The server still limits each role to its own procedures, and a visitor cookie keeps one visitor's guest requests from another. This is not a login and must not guard real data.

## §3 Domain model
- **Money:** whole US dollars, integers. The server computes every price from the catalogue.
- **Dates:** `YYYY-MM-DD`, resort time (Asia/Singapore). Each date is one night or one service day.
- **Demo day:** starts at 04:00 Singapore time. The daily reset, the draft cap and the request limit all follow it.
- **Extra:** one of 11 catalogue items in `app/shared/catalogue.ts`, priced per booking or per person.
- **Reservation, profile, inventory:** imported from the mock property system. Inventory is counted per extra and date.
- **Message:** a sample or a guest request, with one status: open, promise, handover, approved, answered, booked, declined, expired or closed.
- **Tick:** one of seven fixed facts a guest can mark on a request: nut allergy, shellfish allergy, pregnant, child under 8, cannot swim, trouble with stairs, another allergy or health need. Stored with the request.
- **Hold:** places taken by an approval: held, booked or released.
- **Event:** one log line. It holds numbers, codes and message numbers, and never guest text.

## §4 Core behavior
1. **The nine checks are FROZEN** and live only in `app/shared/checks.ts`. They cover catalogue, safety, dates, availability, prices, evidence, sources, manager and promises. They are plain code and never call a model. The server runs them again on every approval.
2. The safety, manager, promise and source checks match phrases. They do not understand language. They lean towards blocking, and a person still reads every reply. A tick is exact: it adds its condition to whatever the words show. An unticked box never removes a condition.
3. **One approval path.** `approve()` in `app/server/desk.ts` runs checks, takes places and records the event in one transaction. The inbox and the concurrency test both call it.
4. **Never overbooked.** Places are taken with one conditional update. The database also refuses `held > capacity`. If any line fails, nothing is held.
5. A hold lasts 24 hours. Confirming books it. Declining or expiry releases it, once. On a sample message, rule 10 can end it sooner.
6. **Two reservation services**, `legacy` and `internal`, share one interface and one set of bookings. Switching to `internal` needs 12 of 12 matching sample cases. Switching back is always allowed.
7. A failed property import keeps the last good data and blocks new holds until an import succeeds.
8. **Drafting.** Live drafts use Claude, only when `LIVE=1`, up to 50 a day. Otherwise, and past the cap, drafts are scripted and labelled so. Names, phone numbers, emails, passports and card numbers are hidden before any text reaches the model.
9. **Hard deletes.** A daily reset deletes messages, holds and guest requests, because it promises to remove guest text. It also deletes the reasons typed for pausing the AI. It archives the log by run. The concurrency test deletes its own rows. The operator reset is the only exception.
10. **A shared demo stays usable.** A pause applies only to the visitor who pressed it. Only shell operators can manually reset the demo. A full shell reset clears all demo tables, including archived logs and quotas. A sample message left alone for 30 minutes returns to its original state, and its places are released. A manager's note is shown only to its writer. A failed import retries by itself after five minutes.

## §5 API surface
tRPC at `/trpc`, one router per role in `app/server/router.ts`. The role comes from the `x-role` header, the visitor from an httpOnly cookie. The client's prices, check results and availability are never trusted.

| Router | Procedures |
|---|---|
| (any) | `status` |
| `guest` | `list`, `stay`, `send`, `confirm`, `decline`, `askAgain` |
| `desk` | `inbox`, `message`, `offers`, `page`, `draft`, `cancelDraft`, `writeByHand`, `takeOver`, `save`, `findSource`, `approve`, `askPromise`, `handOver`, `takeBack`, `confirm`, `decline`, `endHold`, `reopen`, `close` |
| `manager` | `queue`, `decide`, `outcome` |
| `owner` | `activity`, `evaluation`, `pause`, `resume`, `sync`, `importNow`, `simulateTimeout`, `service`, `compare`, `switchService`, `race`, `raceUntil` |

`GET /ready` answers 200 only when the database answers. `/mock-pms/*` is the simulated property system.

## §6 Constraints
Guest request: 500 characters, 3 per visitor and 200 in total per demo day. Reply: 5,000 characters. Instruction to the AI: 200. Pause reason: 120. Manager note: 500. Live drafts: 50 per demo day. Concurrency test: 100 approvals, one run at a time, 60 seconds between runs. English only.

## §7 Stack
Bun, TypeScript, React, tRPC, TanStack Query, Hono, PostgreSQL 17, Tailwind CSS with Preline UI, and the Anthropic SDK. pnpm installs the packages. Docker Compose can run the app as `db`, `api` (Bun) and `web` (Caddy).

## §8 Acceptance criteria
- AC-1 `[screen: landing, not-found]` Four roles open without a password. The page says the resort and guests are fictional and photos are AI-generated. A wrong link offers one way back.
- AC-2 `[screen: guest-picker, guest-maya, guest-tomas, guest-marcus, guest-hana, guest-robert, guest-stay]` Six guests can be chosen. Each guest page, and the server response behind it, holds only that guest's stay, requests and replies.
- AC-3 `[screen: guest-received, guest-sent, guest-limit]` A guest request (up to 500 characters) reaches the staff inbox and says "Nothing is booked yet". A visitor's fourth request in a day is refused. Only the visitor who wrote it can see it.
- AC-4 `[screen: new-message, drafting, what-ai-reads, draft-failed]` Claude drafts from the message with name, phone, email and passport hidden. Instructions inside a guest message are ignored. A failed draft can be retried or written by hand.
- AC-5 `[screen: draft-ready, handbook-page]` Every resort fact in a draft links to the handbook page it came from. An unsupported fact fails the ninth check.
- AC-6 `[screen: draft-blocked, draft-ready]` The server re-runs all nine checks on approval and refuses a failing reply, even if the browser is bypassed. The checks never call a model.
- AC-7 `[screen: add-offer]` Extras unsafe for this guest are shown with the reason and cannot be added.
- AC-8 `[screen: slot-gone, place-taken]` The first approval gets the last place. The other person's approval is refused, their text is kept, and no places are held for them.
- AC-9 `[screen: approved, booked, hold-released, hold-expired, guest-reply, guest-booked, guest-declined, guest-expired]` Approval holds places for 24 hours. The guest or staff can confirm or decline. Declined or expired holds return each place exactly once.
- AC-10 `[screen: draft-promise, promise-waiting, manager-queue, manager-promise, manager-sent, manager-offline, manager-empty]` Only the duty manager can authorise a free promise. A lost connection never looks like a sent decision.
- AC-11 `[screen: complaint, handed-over, manager-complaint]` A complaint cannot be approved in reservations. It goes to the duty manager, who records the outcome.
- AC-12 `[screen: message-in-use, inbox-empty]` Two people cannot approve the same message. A message open elsewhere can be taken over with its text so far.
- AC-13 `[screen: cap-reached, ai-paused, pause-confirm, activity-paused]` At 50 live drafts a day, labelled scripted drafts take over. The product owner can pause AI with a reason, and the server then makes no model calls for that visitor.
- AC-14 `[screen: activity, activity-empty]` Activity figures come from the stored log, which holds no guest text. The demo resets daily at 04:00 Singapore time and archives earlier logs. Web visitors cannot trigger a reset.
- AC-15 `[screen: race-running, race-result, race-failed]` 100 approvals sent at once for one place, through the same code as the inbox, give one hold, 99 refusals and no overbooking. One test at a time, then a 60-second wait.
- AC-16 `[screen: commercial, evaluation]` Confirmed revenue excludes holds. Conversion shows its denominator. Staff time estimates disclose assumptions. Compare two draft versions on identical cases with failure and correction counts. Label illustrative data separately from measured results.
- AC-17 `[screen: sync-alert, sync-ok, holds-paused]` A mock property system API supplies reservations, profiles and inventory. A timeout alerts the owner and blocks new holds until a retry succeeds, by hand or by itself. Replaying an import creates no duplicates.
- AC-18 `[screen: takeover, takeover-blocked, internal-active]` Run the same regression cases against legacy and internal reservation adapters. Block switching on a mismatch. Switching and rolling back preserve bookings and holds and produce audit events.
- AC-19 `[screen: guest-maya, guest-tomas, guest-marcus, guest-hana, guest-robert, guest-stay, guest-sent]` Each guest page has seven optional tick boxes under "Anything we should know?". The ticks are stored with the request and repeated back to the guest after sending. The server refuses a tick that is not on the list. Ticks never reach the log.
- AC-20 `[screen: new-message, draft-blocked]` Staff see what the guest ticked. Each tick rules out the same extras as the same fact in words, in the draft, the offer list and approval. "Another allergy or health need" rules out every spa, dining and activity offer, and the safety check tells staff to hand the message to the duty manager.
- AC-21 `[non-visual]` Clearing cookies does not get past the daily total of guest requests. One visitor's pause does not stop another's drafts. An idle sample message returns to its original state with every place given back.
- AC-22 `[non-visual]` The server log never holds the text of an error that could quote a guest, a model or a query.

## §9 Glossary
- **Extra:** a paid add-on, such as a massage or a boat transfer.
- **Place:** one unit of an extra on one date.
- **Promise:** something free or discounted, which only the duty manager can authorise.
- **Scripted draft:** written by hand or by simple rules, not by a model. Some contain deliberate mistakes.
- **Run:** the time between two resets.
- **Property system:** the hotel's record of reservations and inventory, simulated here.
