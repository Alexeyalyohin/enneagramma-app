# Repeat starts

The result page's existing «Пройти заново» link leads to `/test?retest=1`.
Only clicking «Начать» and successfully creating a new session produces
`test_started` metadata with `start_reason: result_retest`. Opening the intro,
restoring an existing session, or reloading a question creates no new event.

The owner dashboard's «Повторные старты» metric counts these tagged start events
for its selected time window. Repeats remain included in the total starts.
Historical repeats have no marker and are not inferred or backfilled. Like
the other activity metrics, this is a count of events rather than unique people.
The route marker is client-supplied analytics context, not a security assertion.

No schema migration or third-party tracking is added. Only the allowed literal
is accepted by the create-session API; UTM sanitization and soft event logging
remain in place. The metric query requires the existing owner authorization.

Validation: `npm run test:protocol` exercises the real create-session and admin
handlers (normal/repeat metadata, invalid marker, filtered counts, query failure,
unauthenticated access). Live acceptance checks the result link, no increment
before starting, one increment on a repeat start, and no increment on reload.
