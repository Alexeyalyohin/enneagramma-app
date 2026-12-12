# Telegram result handoff — offline linking implementation

Status: prepared locally, **not applied to production**. A disabled-by-default
HTTP callback and atomic lead/session linking are tested locally; no working
ChatPlace flow calls them. The current-result backend for `/mytype` is prepared;
the actual bot command and full multi-result history remain unimplemented. The existing nine type
links and all visible copy are unchanged.

## Contract and trust boundary

`src/lib/leads/telegram-handoff-code.ts` generates 32 random bytes as a
43-character URL-safe code. Only its SHA-256 hash goes to the database.
The raw code is a bearer credential: do not log it, send it to analytics,
or store it with test answers. Malformed input is rejected before lookup.

Migration `20261208190000_telegram_result_handoffs.sql` prepares:

- One reservation per completed test session, with the selected original or
  runner-up type, a 15-minute TTL and explicit consent-version receipt.
- `issue_telegram_result_handoff(hash, session_id, selected_type, consent_version)`:
  a pending reservation can be rotated; a claimed reservation cannot be
  reassigned. Rotation invalidates the previous code.
- `claim_telegram_result_handoff(hash, client_id, telegram_id)`: locks the row
  before checking expiry/identity and recording the claim. An exact identity
  retry returns the original receipt, including after expiry. Another client
  or Telegram ID cannot reuse the code. A failed transaction does not consume it.

Both RPCs are `SECURITY INVOKER`, with empty `search_path`, executable only by
`service_role`. The table has RLS and no anon/authenticated grants or policies.
`client_id` is the ChatPlace subscriber UUID; `telegram_id` is the numeric
Telegram identity. Neither is trusted merely because a browser sent it.

The low-level reservation alone is **not** a lead or completed integration.
It does not update `leads`, `test_sessions.result` or reminder preferences.
The higher-level linking RPC below is used by the prepared callback.
A consent-version parameter records what the trusted issuer
asserts; it cannot prove that the UI actually obtained valid consent.

## Atomic link and completion order

Migration `20261208200000_link_telegram_result_handoffs.sql` adds the higher-level
`link_telegram_result_handoff(hash, client_id, telegram_id)` RPC, service-only and
`SECURITY INVOKER`. It claims the code, resolves the Telegram lead, records the
consent receipt, links the session and chooses the current result in one transaction.
Any failure rolls back the claim, new lead and session link together.

The new immutable `test_sessions.completed_at` is set by a database trigger when
a result is first completed, independent of HTTP delivery or mutable `updated_at`.
Dates supplied on insert and later edits cannot override it. Historical completed
rows remain NULL: this migration does not invent or backfill completion times.
They cannot issue linking codes; handling those old results needs a separately
reviewed historical-data policy or a new test, with user-facing copy approved first.

The lead retains current result provenance in `test_result_session_id` and
`test_result_completed_at`. Selection orders linked, reliably dated completions
by completion time, then UUID for exact ties. An older delivery or retry returns
the **current** result, never restoring an older type. A later claim can apply
the chosen alternative to the same current session; the algorithm result stays
unchanged. An alternative receives no invented wing; a primary wing is copied
only when valid and adjacent.

`chatplace_client_id` is unique on leads, while the existing Telegram ID unique
index resolves the Telegram identity. A session already linked to a different
Telegram lead is rejected. A phone-only lead is not merged or assigned a Telegram
identity using a result code: that code is not proof of phone ownership.
The flow does not change `subscribed_telegram` or ChatPlace tags/reminder state.

The session is locked `FOR NO KEY UPDATE`, permitting foreign-key key-share reads,
and lead updates serialize result selection. The compatibility rationale is in
[PostgreSQL's row-lock documentation](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS).
The native suite below covers local independent-connection contention; actual
Supabase/HTTP and production-version acceptance remain required.

## Shared writers and protected capture

Migration `20261209090000_order_lead_result_writers.sql` moves current-result
selection to `refresh_lead_test_result(lead_id)`. The Telegram linking RPC and
the existing submit hook call the same policy. JavaScript no longer supplies a
type, wing or confidence to persist. Already-current receipts report `applied=false`.
Unknown historical dates do not cause an unordered fallback write.

Capture uses `attach_test_session_to_lead(session_id, lead_id, allow_new_binding)`.
The session is locked and cannot move to another lead. A new association is
allowed only for a server-created, non-Telegram lead; the route derives that
authority from `resolveLead.created`, never a form field. Looking up an existing
phone/username contact is not sufficient authority to attach a fresh session.
An existing association may be retried, refreshing only its own ordered history.
Conflicts return 409 with existing generic validation copy; a failure no longer
looks like a successful capture event. Contact resolution and filling missing
contact fields still precede this RPC: the entire legacy capture route is not
one database transaction. The new session association and result refresh are atomic.

These application writers **require all eight migrations first**. Do not deploy
the source against the old production schema. Missing RPCs fail closed; there
is no fallback to the old unconditional type assignment. The low-level reservation
test still exercises migration one alone; linking/writer tests apply the full chain.

## Local verification

Use the optional PGlite installation outside the app (same setup as
`supabase/tests/session_retention.cjs`), with its `node_modules` in `NODE_PATH`:

```powershell
node supabase/tests/telegram_handoff.cjs
```

The test transpiles and executes the real TypeScript code, then applies the
real migration to a disposable in-memory PostgreSQL database. It checks code
format/uniqueness/hash-only storage, session/type/consent guards, rotation,
expiry, same-owner retries, conflicting identities, claimed-session protection,
failure rollback, RLS/RPC restrictions, and preservation of the algorithm result.

Also run `node supabase/tests/telegram_handoff_links.cjs` for both migrations:
immutable timestamps, new/existing lead identity, same-owner retries, delayed
callbacks, completion-vs-start order, exact ties, alternatives, transaction rollback,
phone-identity conflicts, preserved subscription and service-only RPC permissions.

Run `node scripts/check-telegram-handoff.cjs` with the same `NODE_PATH`.
It executes the real POST handler and real PostgreSQL linking function through a
local RPC transport. Tests cover disabled/stubbed configuration, authentication
before body/database access, strict request validation, chunked body byte limits,
SQL claim/retry/identity conflict, sanitization, no-store responses and rate limiting.
Only the Supabase network transport is substituted; no production DB is contacted.

Also run `node supabase/tests/lead_result_policy.cjs` and
`node scripts/check-lead-result-writers.cjs`. They cover shared SQL ordering,
capture authority/conflicts/rollback, malformed-wing handling and the real
submit/capture/helper paths. The latter substitutes contact resolution and
network transport but executes the actual test engine, handlers and SQL.

`node scripts/check-telegram-mytype.cjs` executes the real current-result handler
and actual SQL in an explicit `BEGIN READ ONLY` transaction. It checks exact
identity matching, chosen alternative/current completion, empty history, consent,
no cached-marker changes, deletion behavior, error sanitization and RPC permissions.

`node scripts/check-browser-handoff-owner.cjs` executes actual session creation,
capture and ownership-gated issuance with real SQL. It checks gated cookie creation,
host/HttpOnly/Secure/Partitioned attributes, hash-only storage, origin and consent,
wrong/missing/duplicate proof, public-UUID/form-hash bypass rejection, failed insert,
immutable ownership, server expiry and permission separation.

PGlite uses one database connection. These tests do **not** prove contention
between independent PostgreSQL connections. The optional native suite below covers
the tested local lock/rotation races. Supabase HTTP behavior and a real ChatPlace
callback remain separate acceptance gates.

## Prepared HTTP callback

`POST /api/integrations/chatplace/claim` is unavailable unless both conditions hold:

- Either `TELEGRAM_RESULT_HANDOFF_ENABLED` or the narrower
  `CHATPLACE_CALLBACKS_ONLY_ENABLED` is exactly `1`.
- `CHATPLACE_HANDOFF_SECRET` is a dedicated 32-byte random value encoded as
  64 lowercase hex characters. Missing values and platform build stubs fail closed.

`CHATPLACE_CALLBACKS_ONLY_ENABLED=1` enables the two authenticated callback
handlers only. With `TELEGRAM_RESULT_HANDOFF_ENABLED` unset or `0`, browser-owner
cookies, owned handoff issuance and referral registration remain disabled. This
permits private callback acceptance before public consent/device rollout. It does
not bypass the bearer check, input validation, consent checks or RPC protections.
It permits both existing callback routes, including claim writes for a valid issued
code; therefore setting it and placing its dedicated secret require a reviewed
operator action. A callback-only pilot is not authorization for positive claims.
The original full-integration gate continues to work as before. To disable all
callbacks, both flags must be unset/`0`; to disable public issuance, the original
full-integration flag must remain unset/`0`.

No secret was generated or configured by this change. Do not reuse the Supabase
service key, a bot token, the ChatPlace project API key or the cron secret.
Authorization is the exact `Authorization: Bearer <secret>` header, compared with
the existing constant-time helper. No browser CORS permission is added.

The prepared ChatPlace request body is JSON, with all three values as strings:

```json
{
  "code": "{{ link_token }}",
  "client_id": "{{ clientId }}",
  "telegram_id": "{{ telegramUserId }}"
}
```

Use the system identity variables, never values collected as free text from a user.
`link_token` must contain the raw 43-character opaque code. When registering the
referral link, set `utm` to that code; the slug may have a separate routing prefix.
Do not pass the slug prefix or the full `/start` command as `code`.
Unknown keys are rejected; the caller cannot supply a session ID or selected type.
The request is limited to 2,048 actual streamed bytes, including when Content-Length
is absent. Privileged database initialization occurs only after configuration,
authentication, rate and input checks. The RPC has a 10-second client timeout.
The separate per-IP limit is 60/minute per application process, with the same
multi-instance limitations as the project's existing limiter. Confirm capacity
against actual ChatPlace egress before enabling; it is not distributed DDoS protection.

Success is `{ "data": { "session_id": "…", "selected_type": 3 } }`, the validated
current linked result, which may be newer than the code's source session.
It is not proof of a delivered Telegram analysis. All POST replies are private/no-store
and noindex. Statuses: 503 disabled/misconfigured; 401 bad authorization;
415 non-JSON; 400 invalid input; 413 oversized body; 429 rate limited;
409 unavailable/expired/conflicting handoff; 500 storage/transport/receipt failure.
Logs omit raw error details, identity, code and secret. A lost response after a
committed claim is recovered by the same-identity idempotent retry.

The route uses an explicit local type assertion for the pending SQL function,
followed by runtime validation of the actual receipt. Generated production
database types and the shared service client factory are unchanged. Replace the
local contract with regenerated types after the migration is applied.

## Prepared current-result read for /mytype

Migration `20261209100000_read_telegram_current_result.sql` extracts the pure
`select_lead_test_result` selector. The updating policy calls it under the lead
lock, while `get_telegram_current_result(client_id, telegram_id)` uses it without
writes. Both identity values must match the same consenting lead. Consent withdrawal,
unknown identity and absent readable history return no row. A disabled subscription
does not block a requested read; reminder preferences remain unchanged.

`POST /api/integrations/chatplace/mytype` uses the same disabled-by-default flag,
dedicated secret, bounded JSON/authentication and private response headers as the
claim endpoint, factored into `chatplace-request.ts`. Its strict body contains
only `client_id` and `telegram_id` as strings. Session ID, username and type input
are rejected. Its separate per-process/IP scope is also limited to 60/minute.

Success returns only `{ "data": { "session_id": "…", "selected_type": 3,
"completed_at": "…" } }`. No raw answers, contact fields, lead ID or wing/confidence
are returned. This is the latest currently owned result, not a full chronological
history. It can read a newer linked completion even if a submit-hook cache update
failed, without changing that cache. The existing provenance timestamp prevents
silently restoring an older result when the current source was deleted.

All result data is runtime-validated. An empty result gives a generic 404;
storage/invalid-result failures give 500, without an old-result fallback. The actual
bot command, variable mappings, error/empty-state messages and response copy are
not configured. New bot wording must be approved before activation.

## Before connecting a live flow

1. Complete consent/seller review for the new processing and approve any new copy.
2. Verify ChatPlace outgoing-HTTP availability and registered-link API limits.
3. Configure and exercise the prepared authenticated callback with a dedicated
   private integration secret only after approval. No browser endpoint may call
   these RPCs with a user-supplied Telegram identity.
4. Apply all eight migrations before deploying the migrated writers, and verify
   the restrictive capture contract against any external callers. The internal
   owner-bound issuer below is prepared; public link registration and wiring are not.
5. Test multi-connection contention, new and returning Telegram users, API failure
   fallback, and permission separation. Regenerate database types after an approved
   migration; none have been fabricated from an unapplied production schema.
6. Only then change the existing CTA behind a disabled-by-default rollout switch.

No additional API credential or ChatPlace secret was created for this increment.

## Browser ownership prerequisite for issuance

The project uses Next.js 16.4.5. Cookie settings were checked against its installed
types and the actual `NextResponse.cookies.set` implementation in the local test;
the references are [NextResponse cookies](https://nextjs.org/docs/app/api-reference/functions/next-response#cookies),
[cookie options](https://nextjs.org/docs/app/api-reference/functions/cookies#options)
and [MDN cookie prefixes/attributes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#cookie_prefixes).

Migration `20261209110000_bind_browser_handoff_owner.sql` binds a newly created
session to a browser proof hash and a database-controlled 30-day issuance expiry.
There is no historical backfill or late claim of an unowned old session. The hash
cannot be replaced; expiry can be shortened for revocation but cannot be extended.

Only when the existing handoff flag AND valid private integration secret are set,
and the bootstrap is a verified same-origin HTTPS POST, session creation uses/sets
`__Host-ennea-test-owner`: 32 random bytes, HttpOnly,
Secure, Path=/, no Domain, SameSite=None, Partitioned, Max-Age=30 days. The browser
cookie may be refreshed on a new test, but every session's DB expiry remains fixed.
Only the hash is inserted with the session, atomically in the existing insert.
No proof/hash is returned in JSON or added to analytics/localStorage. A failed
session insert sets no cookie. Disabled or stubbed configuration sets none.

`issueOwnedTelegramHandoff` is an internal server function, **not a public endpoint**.
It requires HTTPS POST, exact Origin, compatible Fetch Metadata, a single valid
owner cookie, explicit consent and an approved server-supplied policy version.
It hashes the cookie and calls service-only `issue_owned_telegram_result_handoff`,
which verifies the immutable session hash and DB expiry before invoking the
15-minute code reservation. Invalid/absent ownership returns null, never a fake
capture; unexpected storage failures raise a sanitized error. Raw code stays on
the server pending registered-link creation; the working Telegram CTA is unchanged.

Protected sessions also require the same-origin cookie proof in capture, including
retries: a public result UUID or a submitted hash cannot bypass this through the
legacy form. The old three-argument attach RPC overload is replaced with the
four-argument version (default proof NULL), so omitted proof fails for protected
sessions. Legacy unprotected rows retain the existing restrictive capture behavior.
Questions, submit, restore and ordinary static type links remain unchanged. If a
browser blocks cookies, the test remains usable, but automatic binding is refused;
there is no URL/localStorage credential fallback. This proves browser possession,
not the identity of a natural person sharing that browser.

Actual iOS/Android/Telegram, iframe/top-level cookie behavior and RelaxDev Origin
handling remain unverified. Consent/privacy review is required before enabling
cookie collection. No real cookie, secret, DB migration or bot flow was configured.

## Prepared registered-link HTTP adapter

`registerChatplaceLink` is an internal, unconnected adapter for the direct JSON
`tools/call` request documented in the [ChatPlace API guide](https://help.chatplace.io/en/articles/17675983-api-chatplace-как-управлять-проектом-из-своих-сервисов-и-ии-ассистентов).
The endpoint is fixed to `https://mcp.chatplace.io/mcp`; no caller can choose a
destination. Credentials and automation/variable UUIDs must be explicitly supplied
by a server caller. No environment key, credential or permission was created.
It does not issue codes or prove session ownership itself: the future caller must
use the ownership-gated issuer first. It is not called by any public route or UI.

The only remote operation is `ref_links_create`. It registers `eh_<opaque code>`
as the deterministic slug and explicitly sets `utm` to the raw code, matching the
previous transport pilot. It supplies no client identity or subscription tags.
The response must contain one text receipt with a UUID, matching automation,
variable, code, slug, active status, priority, no personal client, no tags, and the
exact expected `https://t.me/Enneagramma_one_bot?start=...` URL. Additional receipt
fields are ignored and never returned. Output is only the link ID and URL, or a
sanitized failure category. Treat the returned URL as a bearer link; do not log it.

Requests use a 10-second abort signal, no-store and redirect rejection. Responses
are capped at 16 KiB of actual streamed bytes, independent of Content-Length.
Unsuccessful/oversized bodies are cancelled; raw API errors/credentials/codes are
not returned or logged. There are no automatic retries. HTTP 401/403/429 are
reported as non-creation failures; other post-dispatch failures conservatively
report `mayHaveCreated=true`, including timeouts and malformed receipts. The future
orchestrator must persist/reconcile uncertain outcomes by deterministic slug
before another POST. This adapter does not perform that reconciliation, reservation
budgeting, expiry deactivation or global project throttling; those remain required
before public issuance. A static type link remains the non-capture fallback.

This is deliberately the vendor's direct JSON subset, **not a general MCP client**.
The [MCP HTTP transport](https://modelcontextprotocol.io/specification/2025-03-26/basic/transports)
also allows SSE, and the [lifecycle](https://modelcontextprotocol.io/specification/2025-03-26/basic/lifecycle)
specifies initialization/session negotiation. The adapter does not negotiate a
session or parse SSE; such a response is an uncertain failure, never success.
Real acceptance against ChatPlace must confirm the documented direct JSON mode,
or replace the transport with a maintained MCP client before enabling the flow.
Only synthetic HTTP transport was used locally; no real registration was attempted.

The official API guide lists Pro at 60 requests/minute per project, Creator at 90,
and Premium with account/common limits and a project ceiling. All keys and staff
share project limits. API requests do not consume the AI quota, except generation
operations; this adapter calls none. Actual project subscription/available capacity
and the maximum count of registered links were not confirmed. Do not equate these
request limits with link capacity or outgoing-HTTP feature availability.

Run `node scripts/check-chatplace-link-registration.cjs` for request/receipt,
wrong-bot/flow/variable/code, tag/personal-link rejection, 401/403/429/500,
transport/RPC/tool errors, malformed/oversized JSON, unsupported SSE, cancellation,
sanitization and no-retry checks. It executes the actual TypeScript adapter with a
synthetic fetch and an always-granted budget stub; the budget/full-stack tests below
exercise the actual SQL gate. It is not evidence of live API permissions or transport support.

## Durable registration intent and capacity

Migration `20261212120000_track_telegram_link_registration.sql` adds the service-only
`telegram_link_registrations` ledger. It contains attempt UUID, code hash, nullable
session UUID, state, remote link UUID and timestamps. It stores no raw code, slug,
bearer URL, API key, Telegram/client identity or test answers. Session deletion sets
the reference to NULL instead of deleting the remote-cleanup record.

`begin_telegram_link_registration(hash, attempt, max_live_links)` acquires a
transaction-scoped advisory lock shared across processes, locks the unclaimed,
unexpired handoff and reserves one pending row. The explicit server cap is required
(1..10000 is only an input safety bound, not an asserted ChatPlace plan capacity).
The caller must use one consistent configured cap. Only a confirmed `true` receipt
authorizes one remote POST after commit. Reusing an attempt or code returns false,
including after a lost acquisition response or a confirmed rejection. Retrying a
request cannot authorize another POST for that code.

Pending, uncertain and registered rows all occupy capacity, including expired and
orphaned rows. Expiry never proves remote deactivation. Code rotation is blocked
while the prior code has any such row. Rejected and acknowledged-inactive rows
release capacity and permit a newly issued code. No historical rows are backfilled.

`record_telegram_link_registration` serializes and validates transitions:

- pending → registered (validated remote creation receipt), uncertain (possible
  creation), or rejected (confirmed non-creation/pre-dispatch refusal);
- uncertain → registered only, based on a positive verified remote receipt;
- registered → inactive only with the same remote link UUID, after confirmed
  remote deactivation;
- an exact repeated receipt is idempotent; stale errors, conflicting remote IDs,
  uncertain → rejected and inactive → registered are refused.

A negative lookup, timeout or expired code cannot clear uncertainty. A crashed
pending intent also remains occupied: do not auto-expire it. Verified operational
reconciliation is still required; no provider read/deactivation worker is added.

`registerReservedTelegramLink` connects that ledger to the prepared HTTP adapter,
internally and behind the existing disabled-by-default integration flag. It accepts
only a code already reserved by owner-gated issuance, explicit server configuration
and capacity. It returns a URL only after the remote receipt is recorded. Any lost
acquisition/final-write response fails closed and leaves the durable intent occupied;
it never logs secret/hash/URL/error bodies or retries the provider. A null result
means use the ordinary static description link, without claiming a captured result.
It is not a public route and does not add ownership authority by itself.

Run `node supabase/tests/telegram_link_registration.cjs` and
`node scripts/check-reserved-link-registration.cjs` with the optional PGlite NODE_PATH.
They exercise the actual eight migrations and orchestrator/RPC SQL; the orchestration
test substitutes the provider adapter and configuration/hash helpers. The HTTP
adapter has its separate synthetic-fetch test above. Checks cover duplicate acquisition, capacity,
expiry, rotation guards, permitted/idempotent/stale transitions, orphan preservation,
rollback, permission isolation and lost acquisition/final receipts.

Advisory lock lifetime follows [PostgreSQL locking documentation](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS).
PGlite uses a single connection: these tests do not establish independent-connection
contention behavior or actual Supabase/PostgREST commit/timeout delivery. The native
suite below covers the selected local races. Real provider reconciliation/deactivation,
request-budget configuration, actual plan capacity and full MCP transport acceptance
remain before public rollout.
No migrations, keys, remote links, scheduled cleanup or bot changes were applied.

## Prepared provider read, discovery and deactivation

The referral adapters now share `chatplace-referral-api.ts`: one fixed-endpoint
JSON transport and one ownership-receipt validator. Registration retains the same
strict contract and 16 KiB limit. Discovery uses a 128 KiB streamed-body limit and
at most 200 returned entries; exceeding either limit fails closed. These are local
resource safeguards, not provider plan limits. The JSON-only/MCP session/SSE
acceptance gate above still applies.

`findChatplaceHandoffLink(config, code_hash)` calls `ref_links_list` once, with no
filter. The connector's `type=manual` filter currently returns a provider SQL enum
conversion error; the unfiltered read returned an array of 19 entries in the
read-only contract check. No local application API key was used for that connector
read. The adapter accepts only an array, counts exact UTM-code hash matches before
validating metadata and refuses duplicates, malformed matches and empty results.
It never registers a replacement or treats absence as proof of non-creation.
There is no pagination/rescan fallback; large projects require an appropriate
provider query before enabling this discovery strategy.

`readChatplaceHandoffLink` reads a known remote UUID and verifies that ID, the code
hash, deterministic slug, exact bot URL, configured automation/variable, priority,
no personal client/tags and a valid active/inactive status. Discovery/read return
only `{id,status}`; raw codes, URLs, unrelated link metadata and API errors do not
leave the adapters or enter logs. This allows a future server reconciler to inspect
a stored hash without keeping the original raw code in the local database.

`deactivateChatplaceHandoffLink` operates on one explicitly selected record:

1. Read and verify its ownership metadata. Invalid/mismatched receipts cause no
   mutation. An already inactive link returns the verified receipt directly.
2. Send one `ref_links_change_status` with only the verified ID and `inactive`.
3. Read the same ID again and verify all metadata and inactive status. A generic
   write acknowledgement alone cannot confirm deactivation. A lost write response
   can recover through this positive read; a failed/changed/unconfirmed read returns
   null and must not free a local capacity slot.

The caller must enforce database expiry or an explicit revocation decision and
persist positive reconciliation through the existing guarded SQL recorder. These
provider functions do not themselves select SQL work, update ledger state, prove
expiry, introduce a public endpoint or enable any worker/schedule. No write request
was sent to real ChatPlace during implementation. Actual read/write acceptance with
a separately configured server key and the full ledger lifecycle remains required.
Per-minute shared project request budgeting is still required: a normal deactivate
attempt uses up to three requests, while an already-inactive check uses one.

`node scripts/check-chatplace-link-lifecycle.cjs` executes the actual adapters,
transport, canonical code hashing and receipt validation with synthetic fetch.
The focused HTTP test substitutes an always-granted budget; the combined test below
uses the real budget and SQL. It covers bounded/duplicate/malformed/mismatched discovery, ownership before write,
positive verification after write, lost write recovery, failed confirmation and
already-inactive idempotence. `check-chatplace-link-registration.cjs` also loads the
actual shared modules so extraction cannot bypass the original registration tests.

## Explicit per-attempt reconciliation with the SQL ledger

Migration `20261212130000_read_telegram_registration_work.sql` adds the service-only
STABLE, SECURITY INVOKER snapshot `read_telegram_link_registration_work(attempt)`.
It returns only attempt UUID, code hash, state, remote UUID and an `expired` boolean
computed from the database clock. It does not expose a session, contact, answers,
raw code/URL or API key. It performs no writes and works in a read-only transaction.
This is seventh in the pending migration chain, not a production schema update.

`reconcileTelegramLinkRegistration` now connects an explicitly selected attempt
to the actual provider adapters and guarded SQL recorder. It validates server
configuration, snapshot shape/identity and the state/remote-ID pairing. Terminal
inactive/rejected states require no provider calls. Nonterminal work follows:

1. Read the stored remote UUID, or bounded-discover exactly one verified match by
   code hash when the creation response was lost. Absence, ambiguity or failure
   returns null; no rejection, replacement creation or capacity release follows.
2. Persist a positively discovered remote UUID as registered before any remote
   mutation. A failed/stale/conflicting SQL write aborts further action.
3. Keep a verified active link whose DB expiry has not passed. Only DB-expired
   active links enter the verified deactivation helper. No caller-supplied flag,
   client clock or request timestamp can force early cleanup.
4. Record inactive only after a fully verified inactive receipt. A link found
   already inactive can be acknowledged without another mutation, even before
   expiry. Unknown/incomplete outcomes stay occupied in the database.

If the remote link was disabled but the final SQL write failed, the row remains
registered and consumes capacity. A repeat can verify the inactive link and retry
only the SQL receipt. If SQL committed but its response was lost, a repeat reads
the terminal state without another provider call. Late/competing writes still pass
through the existing transition/remote-ID guards. Orphaned sessions remain cleanable.

The function returns only `{state}` or null and logs no raw provider/SQL errors or
bearer data. It intentionally does not depend on the creation rollout flag: an
authorized future cleanup caller must be able to reconcile after creation is
disabled. Explicit private provider configuration is still required. No public
endpoint, batch selection, worker, scheduler or production caller is connected.
There is no new /stop, subscription, consent-revocation or early-removal behavior.

Run `node scripts/check-telegram-link-reconciliation.cjs` with the optional PGlite
NODE_PATH. It loads the real reconciler, provider adapters, shared transport,
canonical hashing/validation, request budget and all eight migrations. Only HTTP fetch and the
Supabase RPC wire are synthetic; RPCs execute the actual SQL. Cases include valid
unexpired preservation, positive-only recovery, duplicate/absent/wrong links,
expiry cleanup, stale DB state, missing records, orphaned sessions, remote failure,
lost remote/DB acknowledgements, delayed final writes and capacity release order.
The snapshot is also checked in a READ ONLY transaction and denied to anon/auth.

Actual provider/Supabase delivery and project budget/plan configuration remain
unverified; the native suite below covers the selected local contention cases. A single
expired reconciliation can use four provider requests (initial discovery/read plus
the three-step deactivation); a future worker must budget for that. No real link,
database migration, account key, bot command or recurring task was changed.

## Shared outgoing request budget

Migration `20261212140000_budget_chatplace_requests.sql` adds the eighth offline
prerequisite. A service-only RLS singleton stores at most 60 dispatch-reservation
timestamps, the effective app cap and a shared blocked-until timestamp. It contains
no API keys, bot/client identities, codes, URLs, request bodies or test data.

`acquire_chatplace_request_slot(limit)` locks that one row, reads the database clock
after acquiring the lock, prunes timestamps older than 60 seconds and atomically
reserves one slot or refuses it. An explicit cap of 1..60 is required. This is an
application safety ceiling, not a claim about the actual provider plan. Lower caps
take effect immediately; a higher cap cannot override a lower one while the current
rolling window remains populated. All replicas must use the same configured cap.
Missing state refuses dispatch. No slot is refunded after a transport failure or
lost receipt. There is no waiting loop or automatic retry.

Every create/list/get/change-status call in the shared referral transport now
requires this gate, using the existing private service factory and a five-second
RPC timeout. Missing/invalid/stubbed `CHATPLACE_REQUESTS_PER_MINUTE`, unavailable SQL
or an invalid acquisition receipt prevents HTTP entirely. An explicit true receipt
is necessary. The HTTP request itself retains its ten-second timeout. No env value
was set in production. The shared service factory and generated production database
types are unchanged; the new RPC types use a scoped pending function contract.

HTTP 429 and the exact documented `Rate limit exceeded` JSON-RPC/tool error trigger
`defer_chatplace_requests`. HTTP 429 remains confirmed non-execution; an in-band
RPC/tool error conservatively remains possible execution for the creation ledger.
Both forms of [Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After)
are handled: integer seconds and IMF-fixdate. Absolute dates are converted to an
ISO timestamp and compared against the database clock, not the JavaScript clock.
The persisted pause is at least 60 seconds, capped at 24 hours, and cannot shorten
an existing pause. Unknown/missing formats use 60 seconds. A failed cooldown write
cannot guarantee a broadcast to other replicas; the request still does not retry,
and the independent app budget remains mandatory on later dispatches.

This is shared across this application's replicas using one database for one
ChatPlace project. It cannot meter staff, other keys, external services or connected
assistant requests that bypass the app. Actual API arrival times may differ from
reservation times. Choose a cap with headroom after confirming the plan and all
other project traffic; this is not a guarantee of never receiving provider 429s.
It also does not replace public endpoint abuse protection or the live-link capacity
guard. No public issuance, scheduled cleanup, worker or provider call is enabled.

`node scripts/check-chatplace-request-budget.cjs` executes the real budget helper,
shared referral transport and all eight migrations with synthetic HTTP/RPC wire.
Cases cover the rolling cap and 60-entry bound, stale timestamp pruning, cap
tightening, pause monotonicity, both Retry-After forms, exact in-band rate errors,
no HTTP on invalid cap/SQL failure/missing state, no refund/retry and permission
isolation. `check-telegram-link-reconciliation.cjs` now uses the actual budget
helper/SQL too; only the private client factory and network wire are substituted.
Single-connection PGlite is not independent-connection contention acceptance.

## Native PostgreSQL concurrency acceptance

`scripts/run-telegram-concurrency.cjs` runs the optional native suite on an isolated
Windows loopback PostgreSQL cluster. Its optional tools live in the sibling
`../postgres-concurrency` folder, outside application dependencies. The verified
tool versions are `@embedded-postgres/windows-x64@17.12.0-beta.19` (server reports
PostgreSQL 17.12) and `pg@8.23.1`. Binaries are provided by the
[embedded-postgres npm package](https://www.npmjs.com/package/@embedded-postgres/windows-x64).
No Windows service or existing database is used. Example setup from the app root:

```powershell
New-Item -ItemType Directory -Force ../postgres-concurrency | Out-Null
if (!(Test-Path ../postgres-concurrency/package.json)) {
  Set-Content ../postgres-concurrency/package.json '{"private":true}'
}
npm install --prefix ../postgres-concurrency --ignore-scripts --no-audit --no-fund --save-exact @embedded-postgres/windows-x64@17.12.0-beta.19 pg@8.23.1
node scripts/run-telegram-concurrency.cjs
```

The runner creates a unique data directory with random synthetic SCRAM credentials,
binds only `127.0.0.1` on a selected free port, starts native binaries with hidden
windows and stops the owned server in finally. Native stdout/stderr go to a file
to avoid Windows background descendants keeping captured pipe handles open. Cold
cluster initialization permits 60 seconds; worker statement/lock limits remain
8/6 seconds. Runtime folders/logs remain in the
optional-tools directory; generated local credential files do not belong in source
control or reports. `supabase/tests/telegram_concurrency.cjs` accepts only that
marked local cluster/config, verifies the server's data directory/listen address,
creates a uniquely named disposable database and drops it after closing clients.
It does not accept a generic DATABASE_URL or connect to a production URI.

The fixture can reuse cluster roles across fresh test databases; existing PGlite
tests retain their default role-creation behavior. All eight real migrations are
applied. There are two independent worker backends plus a third monitoring backend,
with distinct backend PIDs asserted. Before releasing the first transaction, the
test verifies `wait_event_type='Lock'` and `pg_blocking_pids` identifies that first
backend as the second's blocker. Statement/lock timeouts bound stalled tests.

Fifteen scenarios pass on native PostgreSQL 17.12:

- budget's last slot, rollback, pruning after lock wait, and cooldown clock after lock;
- conflicting identity claims, same-identity retries and rollback without partial leads;
- code expiry while claim waits, and claimed-session reissue refusal;
- one-shot registration, shared last-link capacity, and both registration/rotation orders;
- latest completion preserved with either older or newer callback holding the lead first.

These are local acceptance results for these scenarios and the fixture/schema,
not proof for every isolation level, production trigger, deployed PostgreSQL version,
replica topology, Supabase/PostgREST timeout or real ChatPlace delivery. No migrations,
runtime application code, credentials or production configuration were changed by
adding this suite. Native package/driver dependencies are not added to the app.
