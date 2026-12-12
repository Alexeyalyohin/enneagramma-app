# Telegram handoff: live acceptance preparation

Status on 2026-12-12: the owner applied the eight-migration atomic package to
production; independent catalog/privilege and legacy-test compatibility readbacks
pass. The gated application was subsequently published through PR #17 at master
42399ace0e36f669adfe3a1ad3da7cdde8060734. Runtime checks confirm the private
integration is unavailable and ordinary test completion still works. Public
issuance and the ChatPlace bot flow remain unconnected. PR18 subsequently added
owner-only read diagnostics at master69c0989: the owner's real authenticated browser
returned all three RPC checks true. Authenticated callback and the consent/copy/device
acceptance gates remain pending.

## Read-only observations

These are initial pre-release observations; later deployment readbacks follow below.

- Chrome project: `Проект alexey.alyohin85`; settings list the intended account
  `@Enneagramma_one_bot`. The existing connector independently reports that bot.
- The connector's action reference exposes `http_request` with `isPro=true` and
  supports private company-secret placeholders in HTTP headers. This describes
  the action, not proof of the current account's execution entitlement.
- Incoming webhook list is empty; its reported plan limit is 30. This does not
  establish the exact subscription, outgoing-HTTP availability or referral-link cap.
- The MCP settings page has four existing assistant keys (two named Codex,
  Claude Code, Claude — Эннеаграмма). Values stayed masked; no existing key was
  revealed, copied, repurposed or modified.
- A blank create-key dialog was opened for review. It separates read/write
  permissions by section, includes `Реферальные ссылки` and offers expiry.
  No name/permissions/expiry were set and the final Create button was not used.
- Unauthenticated, empty JSON POSTs to the public app's `/api/integrations/chatplace/claim`
  and `/api/integrations/chatplace/mytype` each returned HTTP 404 without redirect.
  These addresses are not currently available at the checked production domain;
  this is not an authenticated acceptance test or proof of the exact deployed commit.
- An unauthenticated GET to the intended Supabase REST root returned HTTP 401.
  That confirms a reachable access-controlled endpoint, not the schema, migration
  state, database version or application permissions.

Only metadata/status checks were made. No session/result/lead was submitted and no
Telegram command, mailing, payment, webhook, link creation or deactivation was run.

## Temporary read credential: live read check passed

Purpose: verify the application's direct ChatPlace transport with a small read-only
probe before granting any operational write access or changing the production flow.

| Setting | Proposal |
| --- | --- |
| Name | `enneagramma-readonly-check-2026-12-12` |
| Project | The confirmed project containing `@Enneagramma_one_bot` |
| Permission | Only `Реферальные ссылки` → `Чтение` |
| Expiry | 2026-12-13, subject to the time granularity shown by the expiry control |
| Initial calls | At most `tools/list`, `ref_links_list`, `ref_links_get` for the existing inactive QA reference |
| Secret handling | Private local environment/file outside source control; never paste the value into chat, screenshots, reports or command arguments |

The owner instructed continuation after this specific read-only/expiry proposal
on 2026-12-12. Work proceeds within that scope; no additional write/callback-secret
or rollout permission is implied. The key has not been issued by the agent. The
current native Windows workflow prohibits changing in-app security settings, so
the owner must perform key issuance/secret placement manually. Do not copy the
assistant connector's current credential as a substitute.

A blank private input file was prepared at the sibling path
`../chatplace-live-check/readonly-api-key.txt`, outside the application repository,
with a folder-wide ignore rule. Put only the approved temporary key there. Its value
must not enter source control, screenshots or chat. No live probe starts until the
owner confirms that creation and private placement are complete.

`scripts/probe-chatplace-readonly.cjs` is an explicit operator diagnostic. It reads
that fixed private file and makes at most three direct JSON requests to the fixed
MCP endpoint: tools/list, referral list and detail of the existing inactive QA
reference. It accepts a non-masked `cpk_` credential, rejects redirects, bounds each
request to ten seconds and caps streamed bodies at 512/128/16 KiB respectively.
It does not initialize an MCP session, parse SSE, paginate or invoke write tools.
Unexpected negotiation/schema/authentication or QA state stops the run and yields
only a sanitized reason/booleans/count. Tool advertisements are not proof of granted
permissions. Raw errors, codes, URLs, credentials and response bodies are not printed.

After the owner supplies the credential and confirms readiness:

```powershell
node scripts/probe-chatplace-readonly.cjs
```

This diagnostic is separate from application dispatch before migration/configuration;
its fixed three-call ceiling does not replace the required shared app budget. It is
not a public route, service, recurring check or creation pilot.
`node scripts/check-chatplace-readonly-probe.cjs` tests it with synthetic credentials
and fetch only: method allowlist, maximum calls, private-output discipline, invalid
key, transport-error/SSE/oversize refusal, no cursor following, and QA identity/status.
The abort-signal configuration is checked; actual network timeout timing is not.
Passing these local checks alone does not establish real API acceptance.

On 2026-12-12 the owner confirmed private credential placement. The real diagnostic
completed successfully with exactly three requests: tools/list, ref_links_list and
ref_links_get. Direct JSON transport, referral-list parsing and the existing QA
reference's expected identity and inactive status passed. No writes, messages,
callbacks, real test results or contact data were submitted. Credential values and
raw API responses were not printed or saved in evidence. Advertised write methods
were present, but that is not proof of granted write scope. The requested expiry
and actual permission selections were not independently inspected by the probe.
This verifies the operator diagnostic, not end-to-end application integration or
the deployed application's configuration.

The probe must use the fixed `https://mcp.chatplace.io/mcp` destination, reject
redirects, bound time/body size and print only sanitized capability/status facts.
Do not invoke any create/update/change-status/send operation. If JSON-only mode is
not accepted, record the negotiated requirement and adjust the adapter before any
write pilot. A valid read result does not prove write rights or outgoing callback
delivery. Do not send a real test result, contact or consent receipt during this step.

## Remaining sequence

1. Completed 2026-12-12: owner supplied the temporary credential privately; direct
   JSON transport and the existing inactive QA reference passed the bounded read check.
2. Read the actual subscription/available API capacity and production database
   version/catalog. Confirm eight-migration applicability against the owning schema.
3. Prepare the separate write-pilot access and callback secret for concrete review;
   an approval for the read-only credential does not authorize either one.
4. Perform an isolated synthetic write/callback pilot only after its access and
   any own-account test messages are explicitly authorized. Keep the current
   nine static links and reminder refusal behavior in force.
5. Apply migrations/deploy in the accepted order with integration disabled and
   verify actual Supabase/PostgREST, permission isolation and timeouts.
6. Resolve the deferred consent/seller details and approve new UI/bot copy before
   enabling new data collection or public handoff. Verify real iframe/mobile/new
   and returning-user flows, then enable the intended rollout.

No subscription purchase, live rollout, security grant, recurring monitor or
automatic scheduled action is authorized by this document.

## Production catalog inspection, 2026-12-12

Owner completed manual Supabase sign-in and confirmed the requested temporary-key
revocation. Revocation is owner-reported; the retired key was not reused to test it.
In native Chrome the project reference was verified as `ziukaapuxykwybjpljjg`,
branch main/PRODUCTION. Three successful catalog-only queries returned:

- PostgreSQL 17.6; explicit read-only mode reported `on`.
- Existing `leads` and `test_sessions` have RLS enabled, not forced. Expected
  identity/result/status columns and the partial unique `telegram_id` index exist.
  The existing session selection column is `viewer_selected_type` (smallint).
- New handoff/registration/budget tables and handoff functions are absent. The
  new completion/browser-owner and lead provenance columns are absent too.
  No new-name collision was found in the inspected catalog.
- Both existing update triggers call `extensions.moddatetime()` (C entry point
  `$libdir/moddatetime`, extension 1.0); no additional user triggers were present
  on these two tables. Public functions listed only `is_admin` and retention.
- `supabase_migrations.schema_migrations` is absent. Do not use blanket db push
  or replay the destructive initial-schema migration to establish history.
- The session version default is still `v0.4`. Do not infer the version used by
  current server writes from this default; synthetic fixture defaults differ.
- `service_role` has DML access; client roles have SELECT/admin-only SELECT
  policies, but retain unnecessary TRUNCATE, REFERENCES and TRIGGER table grants.

The operator initially used native setValue for replacement; it replaced only the
current editor input, leaving earlier SQL. This caused SQLSTATE 25001 on the
isolation statement. Inspection of the full selected editor text localized it;
Ctrl+A/paste replaced the whole script, and the corrected catalog query passed.
The failed script contained only catalog SELECTs/transaction settings. No DDL,
business-row query, security change, migration or deployment was executed.

`20261212150000_revoke_client_table_ddl.sql` is a separate, independent hardening
delta for these two inspected tables. It revokes only the three unnecessary
privileges from anon/authenticated, with bounded lock/statement timeouts. SELECT,
row policies and service_role are untouched. The owner applied this independent
delta in production and its effective privileges were read back: all 12 targeted
privilege checks false, SELECT preserved, service_role's seven table privileges
preserved, and RLS/admin-read policies still present on both tables. This does
not enable the Telegram integration. Native Windows policy requires owner
execution for security-setting changes. PostgreSQL explicitly documents that
[TRUNCATE and REFERENCES are outside row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html).

A follow-up scan covered all ten public base tables. The archive had no such
client grants; the remaining seven legacy tables did. The independent
`20261212160000_revoke_remaining_client_table_ddl.sql` removes only those same
three privileges on profiles, club_subscriptions, payments, waitlist_entries,
telegram_access_grants, events and type_descriptions. Existing profile/content
DML privileges are deliberately preserved. The owner applied this second delta;
the result reported zero remaining effective client DDL grants across all ten
public base tables. A separate read-only query reproduced all three baseline
fingerprints exactly (DML privileges, RLS flags, row policy definitions) and the
same ten-table count. No subscription/payment data or behavior is changed by the SQL.

Before that second delta, read-only catalog fingerprints were captured across
all ten tables and anon/authenticated/service_role: SELECT/INSERT/UPDATE/DELETE
`598f19d43282b1fde5243bce90262ecf`, table RLS flags
`ac03ec783dbc578c9e5eef726e258edc`, all public row-policy definitions
`a95a3619977f8056460774f0559db0e5`. Compare after owner execution, alongside
effective checks for the three revoked privileges. These are metadata-only
checks, not a read/write of production customer records.

This catalog check narrows schema uncertainty; it does not establish a full
Supabase/PostgREST callback acceptance, production lock duration, provider write
entitlement, API/referral capacity or permission to enable new data collection.

## Creator API limit and outgoing HTTP tester, 2026-12-12

The account UI confirmed Creator. The current official
[API guide](https://help.chatplace.io/en/articles/17675983) specifies 90 requests
per minute per project for Creator, shared by keys and employees. This confirms
the published plan ceiling, not spare capacity under concurrent project traffic.
The application's explicit budget remains bounded at 60; no production budget
was set or increased. The guide also documents direct tools/list/tools/call JSON
requests and distinguishes the outgoing integration action from incoming webhooks.
No additional subscription was purchased or activated. Referral-link capacity
was not established by this guide or the inspected account limits UI.

The existing paused QA flow `01a25681-ca32-70c7-84c5-65a7e8ac519a` received one
unconnected non-first Action block, `01a26aef-cb1e-7136-9d87-af34a6f7d03f`, with
one `http_request` sub-action. It performs GET only to the application's
`/api/test/result/qa-transport-probe`, with no headers, body, variable placeholders,
response mappings or success/error tags. The malformed session identifier is
rejected by the owning result reader before database lookup. Existing approved
help text and the entry message's next pointer were unchanged.

One explicit click of the editor's Test Request returned HTTP 404 with JSON
error code RESULT_NOT_FOUND and the existing approved generic message. This is
the expected application-level rejection, not a network or plan-denial result.
It proves editor-test reachability and response display for this GET. It does
not prove scheduled/runtime subscriber execution, identity interpolation,
authenticated POST, private-secret substitution, response mapping, callback
atomicity or end-to-end handoff. No subscriber was selected or Telegram message
sent. The flow remains Paused, the action is disconnected and no referral link
was created or activated. Connector readback verified this final configuration.

The next separate pilot still needs a narrowly scoped referral write credential
and concrete authorization for one synthetic link's creation and deactivation.
It must not reuse the revoked read key or request broad bot/chat permissions.
Callback-secret provisioning, production schema/application rollout and the
consent/copy/device gates remain separate from this successful no-data GET test.

## One-link write pilot: performed; uncertain create reconciled and link inactive

Concrete access proposal: a temporary key named
`enneagramma-referral-pilot-2026-12-12`, expiring 2026-12-13, with only
Referral links Read + Write in the confirmed project. No bot/chat/automation,
subscriber, secret or payment permissions are requested for this key. The owner
instructed continuation after this specific scope and one create/deactivate
proposal on 2026-12-12. This authorizes only that bounded pilot; broader access,
callback-secret provisioning and production rollout are not implied. The owner
must issue/place the key manually. Never reuse the revoked read key. The MCP
page in the confirmed project was opened at Create API key. The owner subsequently
confirmed manual creation/private placement and dismissal of the key display.
The agent did not issue or reveal the key. The bounded pilot was then executed
once; see the outcome below.

After saving the value privately, the owner should close the one-time key display
using Done before returning control, so it is not included in UI observations.
During any later UI checks, suppress raw AX output and mask credential-shaped
text; do not capture screenshots of a visible credential.

`scripts/probe-chatplace-write-pilot.cjs` uses the real registration and lifecycle
TypeScript adapters with fixed QA automation/variable IDs. Before execution, use
the existing connector to verify that this QA flow remains Paused. The pilot has
no SQL session, result, consent receipt or Telegram identity. Its random code is
synthetic and points only to the paused QA flow. The newly created link will be
active briefly, then read/verified, deactivated and read/verified inactive.
No Telegram command or link click is part of this proposal.

Fixed private inputs live in the ignored sibling `../chatplace-live-check/`:
`write-pilot-api-key.txt` and `write-pilot-state.json`. The CLI requires the exact
argument `--execute-one-link-pilot`; importing it or running without that argument
does not read a credential or dispatch. The state file is exclusively created and
synced before provider dispatch; it stores only a random attempt ID, code hash,
stage and, after success, referral ID. State updates use a separately synced file
and rename, preserving the original checkpoint if a write fails. A leftover
checkpoint, including an empty/failed one, prevents any automatic create retry.
Do not delete it to rerun an uncertain attempt.

The operator wrapper permits at most four requests, in this order: create, get,
change status to inactive, get. The actual adapters enforce the fixed host,
redirect refusal, ten-second timeout, streamed body caps and full receipt identity
before changing status. Rate limiting pauses further pilot dispatch; no automatic
retry/refund is made. A lost create reply stops for manual hash reconciliation;
failed deactivation stops for manual cleanup. Receipt persistence failure does
not prevent cleanup of an already verified newly created link. Reports contain
only sanitized counters/booleans/enums, never key/code/URL/raw provider errors.

This operator-only four-call limiter substitutes the production shared-budget
dependency when loading the adapters. It is not a production limiter or proof of
Supabase/ledger/callback behavior, and must never be used in an app route or worker.
Once separately approved and the key privately placed, the operator command is:

```powershell
node scripts/probe-chatplace-write-pilot.cjs --execute-one-link-pilot
```

`node scripts/check-chatplace-write-pilot.cjs` uses synthetic transport to cover
the actual adapters, request order/ceiling, credential validation, checkpoint
refusal, no retries after uncertain/rejected creation, incorrect receipts,
deactivation failure and persistence failure, without real API calls. Existing
registration/lifecycle regressions and targeted lint also remain required.

### Real pilot outcome, 2026-12-12

Connector preflight confirmed the expected bot and Paused QA flow; no checkpoint
existed. The explicit pilot dispatched one create request and returned sanitized
`transport`, `manualReconciliationRequired=true`, with stage creation_uncertain.
No create acknowledgement arrived within the adapter's bounded request; the
exact network failure cause was not logged or independently established. This
is not a successful direct-adapter create/deactivate acceptance.

Read-only connector discovery found one new candidate. Node's SHA-256 verified
its UTM against the already persisted checkpoint hash, and its bot URL, slug,
automation, variable, keepPriority, null client and empty tags all matched.
A fresh detail read repeated ownership checks before the single authorized
deactivation. A fresh detail after that operation verified the entire receipt
and inactive status. The checkpoint was durably updated to
inactive_verified_after_connector_reconciliation, with referral ID
`01a26b28-c274-70f7-a6a5-bcec89f3cd9c`. No raw code or URL was printed or saved
in the checkpoint/report; only synthetic API data was processed in memory.

Final readback: QA remains Paused; 20 referral links, 17 active and three inactive,
including this new pilot. Active link count matches the pre-pilot snapshot.
An explicit repeat of the operator command stopped locally at checkpoint_exists,
calls=0; it did not create a second link or issue any provider request. Discovery,
detail, deactivation and detail recovery used four connector calls outside the
operator's one dispatched request, followed by final read-only status checks.

The outcome proves creation occurred, hash-based reconciliation/verified cleanup
worked and the local repeat guard prevented duplicate creation. It leaves direct
create acknowledgement/deactivation under the current request deadline unresolved.
Do not delete the checkpoint, reuse the old read key or silently rerun creation.
No Telegram command/message, result association, consent receipt, production
migration, deployment, schedule or public-flow activation occurred.

### Follow-up read timing and failure classification

A single direct ref_links_get of the verified inactive pilot link returned HTTP
200 and a fully matching inactive receipt in 956 ms under the existing ten-second
deadline. The diagnostic allowed a second, thirty-second read only if the first
deadline expired; it was not needed or sent. No mutation, creation retry or link
click occurred. This current successful read does not identify the earlier
creation failure or prove create latency is acceptable.

The local adapter now adds an optional sanitized failureClass on caught errors:
deadline (its own AbortSignal is aborted), network (dispatch failed before the
response), or response (reading/parsing failed after headers). It never copies
the exception name/message/cause or bearer data. The existing public reason,
mayHaveExecuted/mayHaveCreated uncertainty, ten-second timeout, budget behavior
and no-retry rule remain unchanged. The registration helper and operator report
forward only that fixed enum; the SQL orchestration's decisions are unchanged.

Synthetic tests demonstrate the previous missing classification, then pass for
network failure, an aborted request signal, a forged TimeoutError name on an
unaborted signal and a failing response stream. All uncertain cases remain
mayHaveCreated=true and dispatch exactly once. Registration/lifecycle/pilot and
test-protocol regressions, targeted lint, TypeScript and production build pass.
No updated application code or migration was published to production.

## Full-schema acceptance and atomic upgrade artifact

`node scripts/run-telegram-concurrency.cjs --full-schema` creates a fresh guarded
native test database in the existing isolated loopback cluster. Only this empty
disposable database may execute the historical initial schema. It adds minimal
Auth users/uid substitutes and Supabase-like default table grants, then applies
the real legacy migrations, retention and both already-applied hardening deltas.
It uses the actual moddatetime 1.0 C extension, not a replacement timestamp trigger.

Before the handoff upgrade, ten legacy public tables, v0.4 session default,
absence of unsafe client grants and all three captured production access
fingerprints match. This covers the recorded access metadata, not every aspect
of hosted Supabase or uninspected production objects. Native PostgreSQL is 17.12;
the recorded production version is 17.6. Auth/PostgREST are not emulated.

The exact generated upgrade package is tested on this baseline. A deliberately
injected late error in its disposable copy rolls back earlier new tables/columns
and preserves the historical synthetic row. The unchanged package then applies
successfully. A second whole-package application is rejected by preflight.
Historical completion remains unknown, both legacy moddatetime triggers remain,
and the same 15 independent-backend contention cases pass with the full schema.
The default smaller fixture remains available separately.

`node scripts/prepare-telegram-migration-bundle.cjs` writes local review artifacts
`outputs/telegram-handoff-upgrade.sql` and its SHA-256/source manifest. It never
connects to a database. Exactly eight explicitly named handoff migrations are
included. Each known outer BEGIN/COMMIT pair is checked and removed, then one
transaction surrounds the entire package, with lock_timeout=2s and per-statement
timeout=30s. Preflight requires the two legacy tables and refuses existing new
tables or columns. No initial-schema replay, hardening replay, migration-history
repair, credential setting, public activation or deployment is included.

The owner subsequently executed this package in the confirmed production project;
the result and independent readback are recorded below. For future operations,
retain the package intact and read the complete statement sequence. A failed
operation must be followed by status inspection, not fragment execution or blind
rerun. Do not execute this now-installed package again. Catalog, service-only
grants, historical completion policy and old test behavior passed readback.
The native Windows workflow cannot execute security-setting changes, so the
owner must perform the reviewed production SQL execution manually. Do not use
blanket db push while the existing production migration-history table is absent.

## Production installation readback, 2026-12-12

Chrome showed Success/No rows returned in project ziukaapuxykwybjpljjg after the
owner's manual execution. Separate explicit read-only SQL verified:

- All three new tables have RLS and no effective table privileges for anon or
  authenticated. The two integration tables initially contain zero rows; the
  budget table contains its one singleton row.
- All 17 new functions are SECURITY INVOKER, have empty search_path, deny EXECUTE
  to anon/authenticated and allow service_role. The four-argument protected
  attachment signature is present.
- All six expected new columns exist with their expected types. Both legacy
  update triggers and all four new guards/completion triggers are enabled.
- Initially 11,966 completed historical sessions had NULL completed_at and zero
  had a generated date. No inconsistent dated completion was found. No historical
  date backfill was performed.
- The ten legacy tables' DML privileges, RLS flags and all public row-policy
  fingerprints exactly match the captured pre-upgrade values.

One synthetic public-API test then verified compatibility of the still-deployed
application: session v1.1, 22 answer steps, submit, repeat submit with identical
result and public result read (26 requests total). No contact/consent/Telegram
action was submitted. A separate read-only query on that synthetic session
verified completed status, non-NULL result/completed_at, anonymous lead binding,
no browser-owner hash, 22 answers, exactly one test_started and test_completed
event, and the explicit source qa_migration_20261212. Handoff and registration
tables remain empty. This adds one clearly marked synthetic start/completion to
statistics; it was not silently deleted.

This verifies the production schema/ACL and an ordinary completed-test path,
not every user flow, browser/mobile behavior, actual production RPC through
PostgREST, new application deployment or authenticated ChatPlace callback.

## Gated application release, 2026-12-12

The current master was still 96c822a. Local history was merged with it; one
session-route type-contract conflict was resolved while verifying that the
resulting Git tree was exactly unchanged. Windows Git push failed in its
MSYS/credential-manager helper. The authorized GitHub connector published the
51 reviewed text blobs as one commit, and the remote tree exactly matched local
tree c1e4a52d3f02b291defb1510b08203a266fe2754. No authentication settings changed.

Eleven focused real-handler/adapter/SQL checks, full ESLint and npm audit (zero
findings) passed. The previous successful TypeScript/build/protocol and native
minimal/full-schema cases apply to the unchanged application/SQL sources. No
public UI/copy/static-link or dependency/lockfile diff was present. PGlite 0.6.3
was installed as an optional sibling test tool, not an app dependency.

[PR #17](https://github.com/Alexeyalyohin/enneagramma-app/pull/17) passed all three
preview checks, was merged with exact expected head/base SHAs and produced master
42399ace0e36f669adfe3a1ad3da7cdde8060734. All three master checks and RelaxDev
subsequently reported success; the owning RelaxDev project UI changed to Active.
The existing five unrelated missing-variable warnings were not edited.

Both production private endpoints now return 503/PROVIDER_UNAVAILABLE for empty
unauthenticated JSON, with private,no-store and noindex,nofollow headers. This
confirms the integration remains unavailable, not an authenticated acceptance.
One synthetic v1.1 public-API session, tagged qa_release_20261212, then completed
22 answer steps, submit/repeat-submit and public result read (26 requests), with
stable repeat result, no browser-owner cookie and no owner-hash field in responses.
No contacts, consent, Telegram command or provider call was submitted. This adds
one marked QA session to statistics in addition to the earlier migration smoke.

No callback/provider credentials or environment flags were set. No public handoff
was connected, no bot message/copy changed and no new monitor/schedule created.
Rollback remains the previous 96c822a app with the compatible schema additions
retained; do not roll back by dropping production tables or replaying initial SQL.

## Admin-only read diagnostics contract (next acceptance step)

GET /api/admin/integrations/chatplace/diagnostics reuses requireAdmin, followed
by the existing admin rate limit. It accepts no probe identifiers or credentials
from the caller. The server calls only three existing read-only RPCs on fixed
control identifiers: get_telegram_current_result, select_lead_test_result and
read_telegram_link_registration_work. Each must return an empty array, with a
five-second RPC deadline. No write RPC or external provider is called.

An owner receives only {ok, checks:[{rpc,ok}]} inside the normal data envelope:
HTTP200 if all three checks pass, HTTP503 for failed/unexpected RPC replies.
At the route, unauthenticated/forbidden sessions retain the existing401/403 contract;
the existing admin proxy can reject either before the route with403. Unexpected
authorization/setup failures return a generic500. All outcomes are private/no-store
and noindex/nofollow. Raw database rows/errors, identity, code hashes, credentials
and environment values never appear in replies or logs. This endpoint neither
changes authentication nor enables public handoff/ownership cookies. It permits
production PostgREST acceptance through the existing owner's session without
issuing another service credential or coupling a read check to public activation.

Run the local acceptance with PGlite installed in the isolated tools folder:
`NODE_PATH=../postgres-concurrency/node_modules node scripts/check-admin-chatplace-diagnostics.cjs`.
It executes the actual handler and the three migrated SQL functions and checks
the proxy's early403 privacy headers. No hosted database or provider is used.
The RPC timeout follows the official Supabase [abortSignal documentation](https://supabase.com/docs/reference/javascript/using-modifiers-abortsignal).
Context7 was not available in this session; the installed Next.js route-handler
guide and the official Supabase reference were used.

After deployment, open the endpoint in the existing owner's authenticated browser
session. A403 proves only the access boundary; a200 with three true checks proves
the hosted read RPC path. Neither proves claim/write callbacks, provider lifecycle,
consent, iframe/mobile cookies or readiness to activate public linking.

## Callback-only acceptance boundary

The existing full-integration flag also gates new browser-owner cookies. A private
callback pilot must not turn it on incidentally. The narrower
`CHATPLACE_CALLBACKS_ONLY_ENABLED=1` permits the same two private handlers with the
same dedicated secret, while `TELEGRAM_RESULT_HANDOFF_ENABLED` remains unset/`0`.
No flag or secret is set by deploying this code. Missing/invalid secrets and flags
still fail closed. Browser ownership, issuance and referral creation continue to
require the original full-integration gate.

Local acceptance executes real claim/Mytype handlers and migrated SQL: callback-only
auth rejects wrong bearers before DB access; valid synthetic claims/retries and
current-result reads succeed. Invalid flag/secret configurations stay unavailable.
The existing session handler creates no owner cookie/hash in callback-only mode,
and the owned issuer returns null before any issuance SQL. The original full gate
continues to permit callbacks and ownership as before.

### Next live pilot for review — not yet authorized or executed

1. Owner approves a dedicated temporary callback secret between the operator and
   the existing app only. It is not a Supabase, Telegram or ChatPlace API key.
   No secret value is pasted into chat or reports, and no existing key is reused.
2. Owner places the secret manually in RelaxDev as `CHATPLACE_HANDOFF_SECRET`
   and in the ignored private operator file. Set only
   `CHATPLACE_CALLBACKS_ONLY_ENABLED=1`; retain original full gate unset/`0`.
   Deploy/restart and verify the resulting version before dispatch.
3. Operator dispatches at most five fixed direct HTTPS requests, no redirects or
   retries: missing/wrong bearer ->401; authenticated malformed claim ->400;
   authenticated invalid identity ->400; authenticated Mytype for the fixed
   nil-UUID control identity ->404. No positive claim or issuance is included.
   All replies must remain private/no-store and noindex/nofollow. Raw responses,
   credentials and identities are not logged. A surprising reply stops the pilot.
4. No ChatPlace flow, company secret or provider API call is changed in this pilot.
   No test/contact/consent is submitted and no bot message is sent. This verifies
   direct authenticated app HTTP handling, not ChatPlace-origin delivery or writes.
5. Owner disables the narrower flag and removes the temporary secret after the
   pilot; verify503 with both callbacks unavailable. Public linking remains off.

This proposal creates no credential, new access, live callback invocation or task
schedule. Hosted positive claims, real ChatPlace delivery and public activation
require separate scope and acceptance after this bounded check.
