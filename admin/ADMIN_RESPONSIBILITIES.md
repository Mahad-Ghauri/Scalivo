# Scalivo admin: responsibilities

Who this is for: the Scalivo team members who run the platform, and whoever builds the admin panel.

The admin is the one role that can see and act on **every** business. Owners and staff are limited to
their own business; customers only see their own appointments. That power is why this document
exists. Every responsibility below says what the admin does, when, and what they must not do.

**Status key**

- ✅ **Exists**: works today (API or script).
- 🛠 **Panel needed**: the rule is decided; the admin panel screen still has to be built.
- 📋 **Process only**: done outside the software (WhatsApp, bank app, spreadsheet) until it's built.

---

## 1. Subscriptions and manual payments

Billing is manual. No card is stored, and nothing charges an owner automatically. The admin is the
payment system.

### 1.1 Plans at a glance

| | Growth | Pro |
|---|---|---|
| Price | PKR 3,999/month, or 3,500/month billed yearly | PKR 6,999/month, or 5,999/month billed yearly |
| Staff | up to 5 | unlimited |
| Bookings | ~600/month (soft: customers are never refused) | unlimited |
| Campaign messages | 300/month | 1,500/month |
| Pro-only features | n/a | multi-treatment visits, deposits, daily briefing, live calendar feed, PDF report, boost, extra branches |

The source of truth is `shared/constants/plans.ts`. If this table and that file disagree, the file wins.
Fix this table.

### 1.2 Accepting a payment

| Step | Responsibility | Status |
|---|---|---|
| 1 | Send the owner the amount, the plan, the period and how to pay (bank transfer / Raast, JazzCash, Easypaisa). Use the business's slug as the payment reference. | 📋 |
| 2 | Confirm the money **actually arrived** in the Scalivo account (bank or wallet app). A screenshot from the owner is not proof. | 📋 |
| 3 | Record the payment: business, amount, method, transaction ID, date received, period covered, admin who recorded it. | ✅ (panel: business page) |
| 4 | Set the plan (§1.3). | ✅ |
| 5 | Send the owner a receipt over WhatsApp or email. | 📋 |

**Never** change a plan before step 2 is done. A plan change without a recorded payment is a free
upgrade, and the audit trail will show who made it.

### 1.3 Changing a plan

Two ways, both admin-only:

- **Script:** from `backend/`, `npm run set-plan <slug> <growth|pro> [--trial[=days] | --end-trial]`.
  Run it with just `<slug>` to see the current plan without changing anything. ✅
- **API:** `PUT /admin/businesses/:businessId/plan` with `{ "plan": "pro", "trialEndsAt": null, "reason": "…" }`. ✅
- **Panel:** the plan form on the business page, which requires a reason (the payment reference for an upgrade). ✅

Rules:

- **Upgrade** (Growth → Pro): takes effect immediately after payment is confirmed.
- **Downgrade** (Pro → Growth): at the end of the paid period, not mid-period, unless the owner asks.
  Tell the owner what they lose first (§1.6).
- **Businesses with no plan** (created before plans, e.g. the pilots) are treated as Pro. Do not
  set them to Growth without agreeing it with the owner first.

### 1.4 Trials

- New sign-ups automatically get Growth with a **14-day Pro trial**. Nothing to do. ✅
- The admin may **extend** a trial (up to 90 days, e.g. for a pilot or a slow onboarding) with
  `--trial=<days>`, and must note why. ✅
- The admin may **end** a trial early only if the owner asks or the account is abusive (`--end-trial`). ✅
- A branch (extra business) gets **no** trial. ✅ (automatic)

### 1.5 Renewals and late payment

| When | Responsibility | Status |
|---|---|---|
| 5 days before the paid period ends | Remind the owner with the amount and how to pay | ✅ automatic app notification ("Account and billing"), once per period. 📋 Also send the WhatsApp reminder: the business page's Renewal card has a **Message owner on WhatsApp** button with the text filled in; the overview's *Renewals due* tile lists who needs one |
| Period ends unpaid | 7-day grace period: nothing changes, one more reminder | ✅ automatic app notification, once. 📋 WhatsApp reminder from the Renewal card; the *In grace period* tile lists them |
| Grace period ends unpaid | Move the business to Growth (plan form on the business page) and tell the owner | 📋 Listed under *Grace period over* in the weekly review |

There is no "suspended" state, on purpose. A business that stops paying drops to Growth; it is never
locked out, and its customers can still book. Do not deactivate a business for non-payment.

### 1.6 What an owner loses on downgrade

Tell the owner before downgrading:

- Deposits stop being charged (service settings are kept and come back on upgrade).
- Multi-treatment visits stop being offered online and on WhatsApp.
- The live calendar link stops working (it works again on upgrade).
- Boost stops; daily briefing stops (the Monday summary continues).
- Staff above 5 stay active, but no one new can be added or reactivated until they're under 5.
- Existing appointments are **never** cancelled or changed by a downgrade.

### 1.7 Refunds

- Unused months of a yearly plan can be refunded pro rata if the owner cancels. Record the refund on the
  business page as a refund (stored as a negative amount). ✅
- Refunds go back by the same method they were paid. 📋
- The admin who refunds is not the admin who approved the original payment, where the team size allows. 📋

---

## 2. Businesses and owners

| Responsibility | Detail | Status |
|---|---|---|
| See every business | Name, slug, plan, trial end, WhatsApp status, published or not, owner, sign-up date | ✅ |
| Help onboarding | Walk the owner through linking their dedicated WhatsApp number, services, staff and hours during the pilot | 📋 |
| Merge duplicate customers | Same person with two phone numbers ends up as two customers. Merge only on the owner's request. Business page → "Merge duplicate customers": search, tick the record to keep and the duplicate. Bookings, reviews, family members, messages, notes and opt-outs move to the kept record and the duplicate's profile is deleted. Cannot be undone. Per business only: the global customer records and the payments ledger are not touched, so a later message from the other number can start a new profile | ✅ |
| Account access problems | Verify the owner's identity on their registered WhatsApp number first. Business page → Owners → "Create password link": a one-time link, valid for 1 hour, that lets the owner set a new password on the website. Send it only to the owner's verified WhatsApp. The admin never sees or sets a password. Using it signs the owner out everywhere | ✅ |
| Deactivate an account | Only for abuse, fraud or the owner's written request. Never for non-payment (§1.5). Business page → Owners → "Disable account": signs them out on every device, refuses their login and stops push alerts. "Re-enable account" undoes it | ✅ |
| Ownership transfer | When a business is sold or the owner changes: get written confirmation from the current owner first. Business page → "Transfer ownership" with the new owner's email. An existing owner account gains the business; a new email gets an owner account and a one-time link, valid for 72 hours, to set its password. The previous owner loses the business at once, and both are signed out | ✅ |

Every action above needs a reason and is recorded in the admin audit log.

The admin does **not** edit a business's services, prices, staff or appointments. That's the
owner's job. If an owner asks for help, they share their screen or the admin walks them through it.

---

## 3. WhatsApp session health

This is the most important daily check during the pilot. A business whose WhatsApp link has dropped
is silently losing bookings.

| Responsibility | Detail | Status |
|---|---|---|
| Daily check | Look at every business's WhatsApp status. Anything not `ready` needs action. | ✅ (Businesses → "WhatsApp not ready") |
| Dropped session | The owner gets a push alert automatically. If not fixed within 2 hours in business hours, call or message the owner to re-scan the QR code. | 📋 |
| Number at risk of a ban | Watch campaign volume and failed sends; tell the owner to slow down if their number is being flagged. | 📋 |
| Pilot phones | Phones held by the team must stay charged and on Wi-Fi. WhatsApp unlinks a session if the phone is offline ~14 days. | 📋 |

---

## 4. Marketplace and reviews

| Responsibility | Detail | Status |
|---|---|---|
| Listing quality | Check new published listings: real business, sensible name, photos that belong to it | 📋 |
| Remove a listing | Only for fake, offensive or impersonating listings. Tell the owner why. The owner cannot republish until an admin restores it. | ✅ |
| Review complaints | An owner may report a review. Remove only if it's abusive, fake (no real visit) or contains personal data. A bad but honest review stays. | ✅ (hide, with a reason) |
| Image takedowns | Act on copyright or privacy complaints about uploaded images within 48 hours. Business page → "Review images": "Take down" (with a reason) removes the image wherever it shows and deletes its files. The owner can upload a replacement. Needs image storage (`STORAGE_*`) configured on the API | ✅ |

---

## 5. Customer data and privacy

The admin can technically see every customer of every business. That access is for fixing problems,
not browsing.

- Look at customer data **only** to resolve a specific support request, and note the request.
- Never export, copy or screenshot customer lists or phone numbers.
- Never message a business's customers directly. All customer messages come from the business.
- Customer data requests (e.g. "delete my data") go to the business that holds it; the admin helps
  that owner carry it out. 📋
- Never share one business's data with another business, including between branches with different
  owners.

---

## 6. Security

| Responsibility | Detail | Status |
|---|---|---|
| Admin accounts | One named account per person, never shared. Strong unique password. | ✅ (role exists) |
| Creating admins | Only by a developer, with `npm run create-admin` in `backend/`, and recorded. There is no way to sign up as admin, on purpose. | ✅ |
| Removing admins | The same day someone leaves the team. Their tokens stay valid up to 7 days, so also rotate `JWT_SECRET` if they left on bad terms. | 📋 |
| Audit trail | Every admin action is logged with who, when and why (panel: Audit log). Account changes come with those features. | ✅ |
| Secrets | Never paste `.env` values, API keys, the Firebase key or the R2 keys into chat, email or tickets. | 📋 |

---

## 7. Monitoring and incidents

| Responsibility | Detail | Status |
|---|---|---|
| Health check | `GET /health` reports Mongo, Redis, Postgres and OpenWA. Check it daily; any `ok: false` is an incident. | ✅ |
| Outage | If the API or OpenWA is down: tell affected owners on WhatsApp/phone, note start and end times. Queued messages are sent automatically on recovery. | 📋 |
| Weekly review | Failed messages, unconfirmed bookings, businesses over their booking allowance (a sales lead for Pro, not a problem), and Pro businesses past their grace period. | ✅ *Weekly review* page (7/14/30 days) |
| Evaluation data | During the pilot, keep running the `evaluate` script for the thesis numbers. | ✅ |

---

## 8. The admin panel: what to build

In order of need, based on the above:

1. **Sign-in** for admin accounts only (the existing login, refused for owners and staff).
2. **Businesses list**: name, owner, plan, trial end, paid until, WhatsApp status, published. Filter by
   "WhatsApp not ready", "trial ending this week", "payment overdue".
3. **Business page**: plan change with a required payment reference, trial extend/end, owner
   contact, recent admin actions on it.
4. **Payments log**: record payments and refunds (amount, method, transaction ID, period, recorded by).
   This needs a new `paidUntil` field per business and a payments collection.
5. **Session health board**: every business's WhatsApp status on one screen.
6. **Reviews and listings moderation**.
7. **Admin audit log**: every admin action, searchable.

Built (see [README.md](README.md)): 1–7, plus the §2 account tools (merge duplicate customers,
password links, deactivation, ownership transfer), image takedowns (§4), automatic renewal
reminders (§1.5) and the weekly review (§7).

Known limits: ending a session (password link, deactivation, transfer) is immediate on the API
instance that made the change and takes up to 30 seconds on any other instance. Tokens of a user
that has been deleted outright are not checked; disable an account rather than delete it.

The panel is its own app in `admin/`, requires the `admin` role on every request **on the backend**,
and is never linked from the public site.
