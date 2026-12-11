# How hosted Rakin charges gyms (#565)

Spike, 10 December 2026. No product code. It answers #565's four questions with three
inputs: the code as it stands at `f13713c`, the texts in [`legal/`](../legal/README.md),
and web research done on that day. Each outside claim links its source. Every fact
about a processor's behaviour is marked as **confirmed** (from its documentation),
**snippet** (from a search extract of an official page that could not be fetched) or
**to test** (needs the sandbox).

This spike reshapes #184 (self-serve academies) rather than duplicating it. The
build tickets are #599 to #606 ([section 7](#7-build-plan)).

**The legal and tax parts are research, not advice.** They frame questions for the
lawyer ([section 8](#8-for-the-lawyer)) and the accountant
([section 9](#9-for-the-accountant)).

## For the owner, in short

- **Processor: Mercado Pago Suscripciones, with Flow as a close second.** Both are
  Chilean, both take a card through their own page (Rakin never sees it), and both
  have built-in plans, trials, retries and webhooks. Their fees are the same: 3.19% +
  IVA for money released at once, 2.89% + IVA if you wait. **Neither issues the
  factura to the gym, so Rakin needs a DTE provider in either case.** Choose Mercado
  Pago if three sandbox checks pass (section 1.5). If they fail, choose Flow. The code
  sits behind one interface, so switching later costs only an adapter.
- **Stripe is out.** Chile is not on its list of supported countries. The workaround,
  a US LLC, would break Chilean invoicing.
- **One plan, all features.** Monthly, or yearly at 10× the monthly price ("2 meses
  gratis", the Chilean norm). Prices shown **with IVA included**, because the consumer
  rules most gyms fall under require it.
- **Trial: two calendar months.** That is the shortest trial that always contains one
  full month and its Resumen del mes (written on the 1st), whatever day the gym
  starts. A flat 60 days does not: a gym starting on 2 July gets that Resumen on day 61. Thirty
  days, the industry norm, often ends before a gym has seen a full billing cycle.
  Ninety days stops feeling like a trial.
- **Card at trial start: yes, as you wanted, with two safeguards.** The emails before
  the first charge (day −7 and day −1) each carry a one-click cancel. During the
  trial, cancelling never costs anything. The evidence: a card-required trial
  converts about 2.5× better than a trial without one, but it also brings in far
  fewer sign-ups. Approval by a human already does the filtering, so the card's job
  here is to make conversion automatic, not to keep people out.
- **A human approves every gym.** A gym applies on rakin.app and verifies its email.
  It then waits in **Solicitudes** in the panel. You approve or decline, after
  re-proving your session, and only approval creates the gym (with the same function
  as today). After that the titular accepts the terms and adds the card, and the
  trial starts.
- **Cancelling:** from Ajustes, in the same number of steps it took to sign up (the
  law requires that). Monthly plans end at the end of the paid month, with no
  refund. Yearly plans refund the unused whole months. A cancelled gym keeps read
  access until the end of its period, and then the removal you already have
  (clause 14) takes over.
- **Retracto: probably applies, and can probably be excluded.** Most gyms are micro
  or small businesses, which Ley 20.416 treats as consumers for art. 3 bis. For
  services, the provider may exclude retracto if it says so prominently, next to the
  price, using the words "derecho a retracto" (Decreto 52/2024, art. 6). The
  recommendation is not to exclude it. The trial already covers the window, so
  offering retracto costs almost nothing. This is the lawyer's call.
- **Failure to pay:** Mercado Pago retries 4 times in 10 days. Then Rakin gives 5
  more days of grace with a banner. After that comes read-only: the team reads,
  members still see their page and upload proofs, and nobody on the team can write.
  You suspend from the panel when you decide to. Rakin never suspends or deletes
  automatically.
- **The beta gyms stay free** as `comped`, set by you in the panel. They see no
  card step.
- **What you can start now, in parallel:** the SpA, its RUT and inicio de
  actividades, the bank account, a digital certificate, the Mercado Pago business
  account, and a DTE provider ([section 6](#6-what-the-spa-needs-first)). Then the
  lawyer's review of section 13 of the Términos de servicio.

## What exists today

| Piece | Where | What it gives billing |
|---|---|---|
| Platform panel, operators, `platform_event` | `app/api/platform.py`, ADR 0003 | An operator-only place to approve gyms, see billing state and act, with an append-only log and re-proved sessions for irreversible acts |
| `gym_create` (migration 0077) | panel **Nuevo gimnasio** and `python -m app.gyms create` | Approval reuses it unchanged |
| Terms acceptance, `409 terms_pending` / `terms_outdated` | `app/legal`, migration 0081, `deploy.md` "Creating a gym" | A gating pattern a billing gate can copy. Priced terms are a new version every gym accepts |
| Suspension (#439) and removal (#377) | `platform_suspend_gym`, `app/platform/removal.py` | The end of the line after non-payment, already built and already promised in clause 14 |
| `integrations/` with no-op defaults | `payments.py` (`NoPaymentRail`), `humancheck.py` (Turnstile) | The shape of `integrations/platform_billing`, and the bot check for the application form |
| Resumen del mes (#504, its monthly snapshot #506) | written by the nightly job on the 1st | The visible proof of value that the trial must contain |
| Términos de servicio §13 "Cuando Rakin tenga precio" | `docs/legal/terminos-de-servicio.md` | Promises **60 days' notice** and a new acceptance before any gym pays |

Nothing stores a plan, a price, a subscription or a processor id. Nothing receives a
payment webhook ("Rakin takes no payment webhook yet", `deploy.md`).

## 1. The payment bridge (question 1)

### 1.1 The options

| Option | What the merchant needs | Fee | Payout | Plans and trial | Retries | Tax document | Verdict |
|---|---|---|---|---|---|---|---|
| **Mercado Pago Suscripciones** (`preapproval_plan`, `preapproval`) | Business account. The Chilean KYC list is not published; ask MP | 3.19% + IVA (money at once) or 2.89% + IVA (in 10 days), credit and debit alike [^mp-fee] | Into the MP balance, then a free withdrawal to a bank in about 2 business days [^mp-payout] | Yes. `free_trial` {`frequency`, `frequency_type`} on the plan; the card is tokenised when the gym subscribes [^mp-plan] | Up to **4 in 10 days**, automatic, plus a retry through another acquirer and card updates from the networks [^mp-retry] | None to the gym. MP issues one monthly boleta for its own fees [^mp-boleta] | **Recommended**, subject to 1.5 |
| **Flow** (Suscripciones, Cargo Automático) | Company bank account under the same RUT, plus a public site with prices and terms [^flow-req] | 2.89% + IVA (paid on the 3rd business day) or 3.19% + IVA (next business day) [^flow-fee] | Straight to the bank | Yes. `trial_period_days` on the plan; `subscription/cancel` with `at_period_end` [^flow-api] | `charges_retries_number`, 3 by default, configurable | Its receipt can count as a boleta. No factura | **Fallback**. Caps: CLP 250.000 per charge and 5 charges a day unless raised, which a yearly plan may exceed |
| **Transbank Oneclick Mall** | Affiliation contract, SII inicio [^tbk] | Transbank tariff (% plus a fixed fee); not confirmed | Transbank's | Card on file only. Rakin schedules every charge | None. Rakin builds them | No | Cheapest at volume, most work: scheduler, retries, dunning. Not for the first gyms |
| **Stripe** | A US entity (Atlas) | n/a | USD | Full | Smart Retries | No Chilean factura | **Out**: Chile is not supported [^stripe] |
| **Khipu / Fintoc** (account debits, PAC-like) | KYC | Khipu from UF 0.0125 + IVA [^khipu] | Next business day | A mandate on a bank account, not a card | Not confirmed | No | Later, as a second way to pay for gyms without a card. Khipu's automatic payments cover personal accounts only |
| Reveniu, Kushki, Toku, dLocal | | Reveniu: 1.5–3% on top of the processor [^reveniu] | | | | | Layers or enterprise products: too costly or too big |

### 1.2 Why Mercado Pago

Mercado Pago and Flow are close. Mercado Pago wins on three things:

- **Its retry policy is fixed and documented.** That means Rakin doesn't build
  dunning retries.
- **Its webhooks are signed.**
- **Gyms already know it.** Many take their members' payments through it.

Flow wins on three others, and these are its points if 1.5 fails:

- Its payout goes straight to the bank.
- Its documentation could be read; MP's pages refused automated reads.
- Its retry count is configurable.

Nothing found argues against your choice of Mercado Pago.

### 1.3 The tax document per charge

**Neither processor issues a factura to the gym.**

- MP sells a boleta service, and a card voucher can count as a boleta under SII
  Res. 176/2020, which covers online sales when the operator is registered with the
  SII [^res176].
- But a gym with a RUT and a giro wants a **factura electrónica**, for the IVA
  credit. The SII's free portal has no API [^sii-free].

So Rakin calls a **DTE provider's API** when a charge is confirmed. LibreDTE's plan
with API access is CLP 40.000 + IVA a month for 2.000 documents [^libredte];
OpenFactura (Haulmer), Bsale and Nubox are alternatives whose prices were not found.
Rakin issues:

- a **factura** when the gym gave a RUT with a giro. The terms page already collects
  the razón social and RUT;
- otherwise a **boleta**, or the voucher counts as one. The accountant decides
  (section 9).

The document's folio and PDF link are stored with the charge. The titular downloads
it from Ajustes.

### 1.4 What Rakin stores

**Never card data.** The card is typed on Mercado Pago's page (`init_point`) or in its
card-token form. Rakin keeps:

- `platform_subscription`, one row per gym:
  - `provider` and the provider's `preapproval_id`, `plan_id` and `payer_email`
    (MP rejects a payment if it differs);
  - `cycle` (`monthly`/`yearly`), `price_clp` (IVA included);
  - `status`: `pending_card | trialing | active | past_due | read_only | canceled |
    comped`;
  - `trial_ends_at`, `current_period_end`, `grace_ends_at`, `canceled_at`,
    `cancel_reason`;
  - the card's brand and last four digits, as the processor reports them, so the
    titular can recognise it.
- `platform_charge`: one row per charge the provider reports, with:
  - the provider's payment id (unique), the amount, status and dates;
  - the DTE kind, folio and PDF link, and a refund if any.
- `platform_billing_event`: append-only, like `platform_event`. Every webhook as
  received, with a **unique (`provider`, `event_id`)**, so a replay is a no-op.

**How a webhook is handled:**

1. Verify `x-signature`: HMAC-SHA256 of `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`,
   keyed with the app's secret, compared in constant time, refusing an old `ts`
   [^mp-webhook].
2. Store the event.
3. Answer 200.
4. **Fetch the object from the API**, and change state only from what the API
   says. The webhook is a hint, never the truth.

**Reconciliation, nightly:**

- Re-read every subscription that is not `comped` or `canceled`, and its charges of
  the last 45 days.
- Repair any drift, and log each repair as an event.
- Re-issue any DTE whose issuing failed.

Outgoing calls carry `X-Idempotency-Key` where the API takes it, which is not
confirmed for `preapproval`. Creating a subscription is guarded by Rakin's own row
instead: one live subscription per gym, and a unique constraint.

**Where it lives:** `integrations/platform_billing`, as #184 planned:

- a `PlatformBilling` protocol;
- `NoPlatformBilling` by default, so self-hosting and tests stay untouched, with
  everything off unless `PLATFORM_BILLING` is set;
- `MercadoPagoBilling` as the first adapter.

The DTE provider sits behind its own `integrations/tax_documents` in the same way.
Both are subprocessors of **Rakin's own** data (the titular's name, email and the
gym's RUT), not of members' data. So Anexo A of the Términos de encargo does not
change, but the **Aviso de privacidad de Rakin** must name them.

### 1.5 The sandbox checks that decide Mercado Pago or Flow

Before ticket 3 is built, in MP's sandbox (an hour's work, done in ticket 3's first
commit):

1. **A trial with a card:** does subscribing to a plan with `free_trial` charge or
   hold anything at once (a validation charge)? Can a Chilean **debit** card
   subscribe? Users report debit cards refused for subscriptions; the country is
   unclear.
2. **After the 4th failed retry:** what status does the `preapproval` take (paused,
   cancelled, still authorized)? Does a new card (PUT `card_token_id`) restart
   charging the missed installment?
3. **A yearly plan:** will a `preapproval_plan` with `frequency: 12, frequency_type:
   months` charge about CLP 500.000 at once?

If (1) fails for debit cards, or (2) leaves no way to recover a past-due gym without
a new subscription, switch to Flow before writing the adapter.

## 2. Plans and trial (question 2)

### 2.1 Monthly against yearly

**One plan with every feature, monthly or yearly.** No tiers yet: with a handful of
gyms, a tier is a guess about which features matter, and Rakin's value is the whole
loop. Pricing by number of members can come later; the column is cheap to add.

- **Yearly = 10× monthly.** "2 meses gratis" (16.7% off) is the most common yearly
  discount [^recurly-annual] and what AgendaPro uses in Chile [^agendapro].
- **What each signals:**
  - **Yearly** gyms are committed ones. At low prices, yearly customers are retained
    at 62% against 41% for monthly [^chartmogul-billing], though part of that gap is
    self-selection.
  - **Monthly** churn for small businesses runs about 3–7% a month
    [^vena]. The gym SaaS compared are mostly monthly only, with no contract (section
    2.3).
  - Offer both, default to monthly in the trial, and offer yearly in the email before
    the first charge.
- **Prices are shown with IVA included.** Art. 30 of Ley 19.496 requires it, and it
  applies to micro and small businesses (section 4.1).

The price itself is the owner's decision and stays out of this document.

### 2.2 Trial length: 1, 2 or 3 months

| | 1 month | **2 months** | 3 months |
|---|---|---|---|
| What comparable SaaS do | The self-serve gym tools: Gymdesk, Kicksite, Spark, TeamUp [^gym-table] | Rare | Promotions only |
| Conversion evidence | Short trials convert a little better (7 ≤ 14 ≤ 30, small gaps) [^trial-len] | Over 61 days converts worst, but only by about 10 points [^recurly-trial] | Same, worse |
| A full billing cycle in Rakin | Only for a gym that started on the 1st and imported its members on day one | **Always**: every start date contains one full calendar month | Two or three |
| Its Resumen del mes (written on the 1st, #506) | Arrives for a gym that started in the last days of a month; for most, after the trial | **Always before the trial ends.** A gym starting on day *d* between the 2nd and the 31st has its first full month's Resumen on the 1st of month +2, and its trial ends on day *d* of month +2. A gym starting on the 1st has its starting month as its first full month: that Resumen comes on the 1st of month +1, a month before its trial ends on the 1st of month +2. A flat 60 days misses it for a start on 2 July or 2 December (day 61) | Always |
| Feels like a trial | Yes | Yes, if the emails count it down | No: it feels free, and the charge surprises |
| Card on file that long | Fine | Acceptable with the −7 and −1 notices | The "forgot to cancel" risk grows |

**Two calendar months**, counted from when the card is added: `free_trial` with
`frequency: 2, frequency_type: months`. The emails:

- the welcome;
- one month in: "va la mitad", with the activation checklist (2.4);
- day −7, with the yearly offer and cancel;
- day −1, with cancel;
- the first charge, with the factura.

### 2.3 Asking for the card at trial start

| | Card at start (opt-out) | No card (opt-in) |
|---|---|---|
| Trial to paid | About 49% [^fps], or about 30% [^chartmogul-conv] | About 18%, or 4–6% |
| Sign-ups | About 3.4× fewer (2.5% against 8.5% of visitors) [^fps] | More |
| Paying customers per visitor | About 1.2% | About 1.55%: more, on that data |
| The one controlled study (consumer, 1.4M readers) | Auto-renewal cut sign-ups by 35%. It gave more subscribers early, and the gap faded within a year | 23% more paying subscribers over the whole period [^hec] |
| Gym SaaS | None of those that say asks for a card | Gymdesk: "no credit card" |
| Risk | Disputes on the first charge ("didn't recognise it") | None |

The evidence leans against the card for products that compete for sign-ups. Rakin
doesn't. A human approves each gym, so the volume argument doesn't apply, and the
card's filtering repeats what approval already did. **What the card still buys is
automatic conversion**: no chasing a titular to come back and pay, and no gym that
drifts into day 61 with nothing set up.

Recommendation: **ask for the card at trial start, as the owner wants**, with:

- the countdown emails;
- cancelling in one step during the trial, and never a charge for it;
- the first charge's email naming the amount, the plan and how to cancel.

**Watch one number:** approved gyms that never add the card. If more than about a
third stall there, move the card to day 45 of the trial. The model allows it, since
`pending_card` is a state, and the adapter would create the subscription with the
remaining days as its trial.

### 2.4 Activation and churn: "seeing results" in Rakin's own data

Counts per gym, read by a `rakin_platform` function as the panel reads everything.
Never a person's data. A gym is **activated** when, inside the trial, it has:

| Signal | From | Bar |
|---|---|---|
| Members in | `membership` | at least 10 members with an active plan |
| Money recorded | `payment` | at least 5 payments recorded or validated |
| Reminders sent | `message_log` (`payment_overdue`, `statement`) | at least one nightly run sent one |
| A Resumen del mes | #506's monthly snapshot | one month written |
| The team | staff signed in | optional, shown but not required |

The panel's gym screen shows these four as a checklist. **Solicitudes › En prueba**
lists trials with their progress and days left, so the owner can call a gym that
stalls at members or payments. The bars are a first guess, to be checked against the
first gyms.

**Churn**, monthly, in the panel:

- trial to paid (activated trials and the rest, apart);
- cancellations by reason (asked when cancelling, one select and optional text);
- involuntary churn: `read_only` reached;
- recovered: `past_due` that came back `active`;
- logo churn by cycle.

All of it comes from `platform_subscription` and `platform_billing_event`.

## 3. A human approves each gym (question 3)

### 3.1 The flow

1. **Apply, on rakin.app.** "Solicitar acceso" on the landing page leads to
   `/solicitud` on the base host. The form asks for:
   - the academy's name;
   - what it teaches;
   - the city;
   - about how many members;
   - what it uses today (optional);
   - the owner's name, email and phone.

   It is protected by Turnstile, a honeypot and rate limits, as the join form is
   (#154, `integrations/humancheck`).
2. **Verify the email.** A magic link confirms the address before the application
   is listed. An unconfirmed application is deleted after 7 days.
3. **Wait in the panel.** **Solicitudes** lists confirmed applications. The owner
   gets one email per new application.
4. **Approve or decline**, with a session proved in the last 10 minutes (as a rename
   does). It is logged in `platform_event` as `application_approved` or
   `application_declined`.
   - **Approving** opens **Nuevo gimnasio** pre-filled (slug proposed from the name,
     editable) and runs the same `gym_create`, so an approved gym and a hand-made one
     are the same gym. Its subscription starts as `pending_card`. The invitation to
     accept the terms goes out as today.
   - **Declining** sends a short, polite email, with no reason required. The
     application is kept 90 days, so a repeat can be recognised, then deleted.
5. **Terms.** The titular signs in from the invitation and accepts both texts, as
   today. The Términos de servicio now carry the price, the trial and how to cancel.
6. **Card.** Next comes **Activa tu prueba**:
   - the plan;
   - the price with IVA;
   - "2 meses gratis, el primer cobro el <fecha>";
   - "puedes cancelar antes sin costo", and the retracto line (4.1);
   - a button to Mercado Pago's page.

   When the webhook and the API confirm the subscription, its status becomes
   `trialing`. Until then the gym's API answers `409 billing_pending`, exactly as
   `terms_pending` does: the gym takes no data until it is trialing.

### 3.2 How it fits what exists

- **Gyms created by hand from the panel stay possible**: partners, a gym moved from
  self-hosting, the beta gyms. Approval only adds a front door that ends in the same
  `gym_create`. A hand-made gym starts as `pending_card` by default, or `comped`
  with a ticked box.
- **The beta gyms become `comped`**, with no subscription. When §13's terms take
  effect they accept them like everyone else, with 60 days' notice
  (Términos de servicio §13). A comped gym can later be offered a trial or a plan
  from the panel.
- **#367's acceptance is unchanged.** It gains a gate after it (`billing_pending`).
  The order is terms first, then card: the card authorises a price the gym has just
  accepted in writing.
- **#184 changes:** `/registro` becomes `/solicitud`, and nothing is created until
  approval. Its "Payment provider integration", "read-only" and "lifecycle emails"
  pieces become tickets 1–6 below.

## 4. Cancelling, retracto, refunds and failure to pay (question 4)

### 4.1 Retracto

What the law says:

- **Art. 3 bis b), Ley 19.496** (as replaced by Ley 21.398, 2021) gives 10 days to
  withdraw from contracts concluded electronically. For services, the days count
  "desde la celebración del contrato". Only for services may the provider exclude
  the right, informing of it "de manera inequívoca, destacada y fácilmente accesible"
  before contracting and paying [^ley21398].
  - If the written confirmation of art. 12 A (a full copy of the contract) is not
    sent, the period becomes 90 days.
  - A refund is due within 45 days, for what was not yet served.
- **Decreto 52/2024, art. 5:** for services, retracto runs within 10 days **and
  before the service starts**. The service counts as started from when the provider
  tells the consumer so. **Art. 6:** an exclusion must be shown in Spanish, beside
  the price, at least as large, naming the "derecho a retracto", and not only in the
  terms [^d52].
- **Does it reach a gym?** **Ley 20.416, art. noveno** applies Ley 19.496's Título II
  párrafos 1° (which holds art. 3 bis), 3° and 4°, and Título III párrafos 1° to 4°
  (art. 30, the price with taxes), to contracts between micro and small businesses
  and their providers [^l20416]. A micro business sells up to 2.400 UF a year, a
  small one up to 25.000 UF. Nearly every gym qualifies.
  - **Not settled:** whether a non-profit club or corporación deportiva is an
    "empresa" under that law. No ruling was found applying it to B2B software.

**Recommendation:**

- **Don't exclude retracto.** With a two-month trial, the 10 days end long before the
  first charge, so honouring it costs nothing.
- **Do send the art. 12 A confirmation.** The terms copy already emailed on
  acceptance does this. Without it, the window becomes 90 days, which would reach
  the first charge.
- Say it on **Activa tu prueba**: "Tienes derecho a retracto por 10 días desde hoy;
  durante la prueba, además, puedes cancelar sin costo en cualquier momento."
- **The lawyer decides** whether to keep it, or to exclude it in art. 6's form.

### 4.2 Cancelling

- **From Ajustes › Suscripción, by the titular, in one step and a confirm.** No
  call, no email to support. Art. 17 B forbids termination that is harder than
  signing up [^ley21398], and since 2021 any clause limiting the means to exercise
  rights is abusive (art. 16 h).
- **During the trial:** the subscription is cancelled at the processor at once, no
  charge ever happens, and the gym turns read-only on the day the trial would have
  ended. Clause 14's removal follows if the gym doesn't come back.
- **Monthly:** the subscription ends at the end of the paid period, with no refund.
  This is the norm (Shopify, Gymdesk, TeamUp) [^shopify]. The gym keeps writing until
  then.
- **Yearly:** refund the **unused whole months**, at the yearly price's monthly
  rate. Basecamp does this [^basecamp]; Notion refunds only within 30 days
  [^notion]. Prorating is the friendlier choice, it avoids disputes, and it is
  easy to defend if a gym is held to be a consumer. A refund goes through the
  processor's refund API. The DTE gets a nota de crédito.
- **After the end:** the gym is `canceled` and read-only. The removal (#377) starts
  only by the operator's hand, as today. The panel lists cancelled gyms with
  "Iniciar eliminación". Data is kept as clause 14 says: 30 days to ask for the
  export, deletion within 30 more, backups gone within 60.

### 4.3 Failure to pay

| Day (from the failed charge) | Processor | Rakin |
|---|---|---|
| 0 | First failure, then a retry through another acquirer | `past_due`. Email to the titular: "No pudimos cobrar", with **Cambiar tarjeta** (a new card on MP's page, then PUT `card_token_id`). A banner for the titular and anyone with `money_read` |
| 0–10 | Up to 4 retries | The banner stays. Email on day 3 and day 7 |
| 10 | Retries over | Email: "Tu cuenta quedará en solo lectura el <fecha>" |
| 15 | | **`read_only`**, from `grace_ends_at`. Writes by the team answer `409 billing_read_only`, the gym reads everything, export works. **Members keep their page and can upload proofs**, and the nightly jobs keep running (statements, billing periods). A lapse in Rakin's payment must not break the gym's own billing to its members |
| 15 onwards | | The panel's **Por suspender** list. The operator suspends when they choose (#439, reason "falta de pago"). Suspension stops the jobs and closes the host, as today |
| any day | A charge succeeds | `active` at once, banner gone, email "Listo, tu cuenta está al día". A suspended gym is resumed by the operator, and `catch_up` (#463) fills the days |

Removal after a non-payment is the same manual removal, under the same clause 14
dates. **The Términos de servicio must say this**, because §8 today only lets Rakin
end service with 60 days' notice, or suspend for misuse (section 8).

`read_only` is new code, but it reuses the gate the terms already use: one
dependency on every gym write (staff routes), keyed on the subscription status,
with exceptions for:

- the member's own page and proofs;
- `/api/me`;
- the export;
- Ajustes › Suscripción itself.

## 5. What is deliberately left out

- **Members paying their gym by card** ("Lo que viene"): a separate question.
  `integrations/payments.py` stays as it is.
- **Tiers and a per-member price**: one plan until there is evidence.
- **Coupons and referral credits**: by hand in the panel (a price override on a
  subscription) if ever needed.
- **Transfers or PAC for the platform charge** (Khipu, Fintoc): later, if gyms ask
  to pay without a card.
- **Automatic suspension or deletion**: always the operator's act.

## 6. What the SpA needs first

These have no code. The owner can start them now, in roughly this order. Times are
typical, not promised.

| # | Step | Needs | Typical time |
|---|---|---|---|
| 1 | Incorporate the SpA at tuempresaenundia.cl | Partners' Clave Única, statutes (giro, capital) | Same day once all sign [^eud] |
| 2 | RUT and **inicio de actividades** at the SII, with the activity code (accountant: 620100 or 631100; one may be exempt from IVA, section 9) | Step 1 | Days |
| 3 | **Patente municipal** where the SpA has its address | Step 2 | Days to weeks |
| 4 | **Company bank account** | Certificado de vigencia, statutes, e-RUT, inicio, the representative's ID | 1–4 weeks |
| 5 | **Digital certificate** (firma electrónica) for the representative | ID | Same day, paid |
| 6 | **DTE provider** account (LibreDTE or another), certification as an electronic issuer, and folios (CAF) | Steps 2 and 5 | 1–3 weeks |
| 7 | **Mercado Pago business account** in the SpA's name, KYC passed, withdrawals to the account in step 4, production credentials | Steps 1, 2 and 4 | Unknown: ask MP |
| 8 | **Lawyer**: Términos de servicio §13 and §8, Aviso de privacidad de Rakin with the company and applicants, retracto (section 8) | Step 1 for the company data | Weeks |
| 9 | **Notify the beta gyms**: 60 days before the new terms take effect (§13) | Step 8 | 60 days |

Steps 1–7 can run while tickets 1–5 are built. Step 9's 60 days is the longest wait
on the path to the first charge to a **current** gym. It doesn't hold up a **new**
gym: a new gym accepts the priced terms when it signs up, and its first charge comes
when its trial ends.

## 7. Build plan

In order. **Before the first gym is charged**, tickets 1 to 6 must be merged, the
lawyer's terms published and accepted (step 8), and steps 1–7 done. Tickets 7 and 8
let gyms in without the owner's hand and measure them; the first paying gyms can be
created from the panel without them.

| # | Ticket | What | Size | Before the first charge |
|---|---|---|---|---|
| 1 | #599 | Platform billing model: `platform_subscription`, `platform_charge`, `platform_billing_event`; `integrations/platform_billing` with `NoPlatformBilling`; `PLATFORM_BILLING` off by default; `comped` and `pending_card`; the panel shows each gym's billing status and can comp one; `409 billing_pending` gate | M | yes |
| 2 | #600 | Mercado Pago adapter: the sandbox checks (1.5) first, then plans (monthly and yearly), subscription with a two-month trial, signed webhook endpoint, idempotent event log, fetch-to-confirm, nightly reconciliation, refunds | L | yes |
| 3 | #601 | Ajustes › Suscripción and **Activa tu prueba**: plan, price with IVA, trial end, card brand and last four, change card, switch to yearly, cancel in one step with a reason; the retracto line | M | yes |
| 4 | #602 | Tax documents: `integrations/tax_documents`, a DTE per confirmed charge (factura with RUT and giro, else as the accountant says), nota de crédito on a refund, retry in the reconciliation, download from Ajustes | M | yes |
| 5 | #603 | Lifecycle emails: welcome, one month in, −7, −1, charge with its document, failed (day 0, 3, 7, 10), read-only, back to active, cancelled | S | yes |
| 6 | #604 | Past due and read-only: banner, `grace_ends_at`, `409 billing_read_only` on staff writes with the exceptions in 4.3, the panel's **Por suspender** list | M | yes |
| 7 | #605 | Solicitudes: `/solicitud` on the base host, email verification, the panel's list, approve (into `gym_create`, pre-filled) and decline, retention of 7 and 90 days, "Solicitar acceso" and prices on rakin.app | M | no |
| 8 | #606 | Trial activation and churn in the panel: the four signals per gym, **En prueba**, monthly conversion and churn | S | no |

The legal texts (§13 and §8 of the Términos de servicio, and the Aviso de privacidad
de Rakin) are the lawyer's, tracked like #367, not a code ticket. Once written,
publishing them is a terms version bump, which the app already handles.

## 8. For the lawyer

1. **Retracto** (4.1):
   - Does art. 3 bis reach a gym through Ley 20.416 art. noveno? Does it reach a
     non-profit club, or a person with inicio de actividades?
   - Is offering it, with the art. 12 A confirmation sent on acceptance, the right
     choice, or should it be excluded in Decreto 52 art. 6's form?
   - Does a two-month free trial change when "the service starts" (art. 5)?
2. **Termination:**
   - §8 today lets Rakin end service only with 60 days' notice, or suspend for
     misuse. Add read-only after 15 days of non-payment, suspension at the
     operator's discretion after that, and removal under clause 14.
   - Is one-step cancellation by the titular in the app enough under art. 17 B?
3. **Refunds:**
   - Monthly with no refund.
   - Yearly prorated by whole months.
   - Valid between businesses, and against a gym held to be a consumer?
4. **Price changes:** a new price as a new terms version the gym must accept, with
   30 days' notice and the right to leave without cost. That is today's §7, applied
   to price. Is it enough against art. 16 a)?
5. **Free trial that converts:**
   - Is the card at trial start, with notices on day −7 and −1, compliant?
   - Should the first charge need a fresh click?
6. **Applicants' data** in the Aviso de privacidad de Rakin:
   - applications kept 7 days unconfirmed and 90 days if declined;
   - the processor and the DTE provider as Rakin's own processors.
7. **Liability** in the paid service: §9's exclusion was written for a free beta.

## 9. For the accountant

1. **The activity code and IVA:** 620100 (software) or 631100 (hosting and data
   processing)? One unofficial source lists 620100 as exempt. Since Ley 21.420,
   services are taxed unless exempted [^circ50].
2. **Factura or boleta per charge:**
   - factura to every gym with a RUT and giro;
   - for a club or a person without a giro, a boleta, or the processor's voucher
     under Res. 176/2020?
   - Is Mercado Pago (or Flow) a registered operator for that?
3. **Mercado Pago's own fees:** its monthly boleta gives no IVA credit. Can the SpA
   get a factura for them?
4. **Refunds:** a nota de crédito on a prorated yearly refund, and its timing against
   the processor's refund.
5. **Records:** how long to keep `platform_charge` and the DTEs (6 years?). The
   lawyer asked the same for members' billing.
6. **Recognising yearly revenue** charged up front.

[^mp-fee]: Mercado Pago, "Costos por recibir pagos" (snippet): https://www.mercadopago.cl/ayuda/costos-comision-recibir-pagos_2002
[^mp-payout]: Third-party comparison, not official: https://tasas.cl/mercado-pago
[^mp-plan]: MP developers, subscriptions with an associated plan (snippet): https://www.mercadopago.cl/developers/es/docs/subscriptions/integration-configuration/subscription-associated-plan
[^mp-retry]: MP developers, authorized payments (snippet): https://www.mercadopago.cl/developers/es/docs/subscriptions/integration-configuration/subscription-no-associated-plan/authorized-payments ; retries: https://www.mercadopago.cl/developers/es/docs/automatic-payments/recurring-charges/retry-recurring-payments
[^mp-boleta]: https://www.mercadopago.cl/mp/boletas-electronicas ; SII authorisation of Mercado Pago Emisora's monthly boleta (snippet): https://www.sii.cl/normativa_legislacion/resoluciones/2023/reso3.pdf
[^mp-webhook]: https://www.mercadopago.com/developers/es/docs/your-integrations/notifications/webhooks
[^flow-req]: https://web.flow.cl/en-cl/preguntas-frecuentes/cargo-automatico/
[^flow-fee]: https://web.flow.cl/es-cl/tarifas
[^flow-api]: https://developers.flow.cl/api
[^tbk]: https://www.transbankdevelopers.cl/documentacion/oneclick ; https://ayuda.transbank.cl/como-vender-transbank
[^stripe]: https://stripe.com/global (Brazil and Mexico are the only Latin American countries listed)
[^khipu]: https://www.khipu.com/en-us/page/tarifas-pagos-automaticos
[^reveniu]: https://www.reveniu.com/
[^res176]: SII Res. Ex. 176/2020: https://www.sii.cl/normativa_legislacion/resoluciones/2020/reso176.pdf
[^sii-free]: https://www.sii.cl/factura_electronica/factura_sii.htm
[^libredte]: LibreDTE FAQ, 26 February 2026: https://www.libredte.cl/faq/activacion-precios-y-terminos.pdf?full=1
[^recurly-annual]: https://recurly.com/research/saas-benchmarks-for-subscription-plans (2019 data)
[^agendapro]: https://agendapro.com/cl/planes-int
[^chartmogul-billing]: ChartMogul, SaaS Billing Report (2024 data, vendor): https://chartmogul.com/reports/saas-billing-report/
[^vena]: Vendor table citing Recurly and Paddle: https://venasolutions.com/blog/saas-churn-rate
[^gym-table]: https://gymdesk.com/pricing ; https://kicksite.com/pricing/ ; https://sparkmembership.com/pricing/ ; https://goteamup.com/pricing . Mindbody, Glofox, Zen Planner and Wodify sell through a demo instead.
[^trial-len]: ChartMogul, SaaS Conversion Report (2026, vendor): https://chartmogul.com/reports/saas-conversion-report/
[^recurly-trial]: Recurly (vendor, older data): https://recurly.com/research/subscriber-acquisition-benchmarks
[^fps]: First Page Sage (an agency reporting on its clients, 2022–2025): https://firstpagesage.com/seo-blog/saas-free-trial-conversion-rate-benchmarks/ . Paying customers per visitor is this document's arithmetic on its figures.
[^chartmogul-conv]: https://chartmogul.com/reports/saas-conversion-report/
[^hec]: Miller et al., HEC Paris, a field experiment with a newspaper: https://www.hec.edu/en/dare/brands-behaviors/automatic-renewal-can-cost-subscription-firms-subscribers-0
[^ley21398]: Ley 21.398, Diario Oficial 24 December 2021: https://www.diariooficial.interior.gob.cl/publicaciones/2021/12/24/43136/01/2061725.pdf
[^d52]: Decreto 52 (Economía), Diario Oficial 27 August 2024: https://www.diariooficial.interior.gob.cl/publicaciones/2024/08/27/43935/01/2535265.pdf
[^l20416]: Ley 20.416 arts. segundo and noveno (unofficial consolidation; check on leychile): https://iura.cl/20416/noveno , https://iura.cl/20416/segundo
[^shopify]: https://help.shopify.com/en/manual/your-account/manage-billing/refund-policy-subscriptions
[^basecamp]: https://basecamp.com/rights
[^notion]: https://www.notion.com/help/refunds
[^eud]: https://www.economia.gob.cl/wp-content/uploads/2013/10/Boletin-Empresa-en-un-Dia-septiembre.pdf
[^circ50]: SII Circular 50/2022: https://www.sii.cl/normativa_legislacion/circulares/2022/circu50.pdf
