# Owner password recovery

The dashboard's standard recovery email redirects to the configured Site URL
with an implicit session in its URL fragment. No custom SMTP or email template
is required. Only the owner uses Supabase Auth in this application.

After deploying this change, set **Authentication → URL Configuration → Site URL**
to `https://test.enneagramma.one/auth/reset-password`. This is the full default
authentication landing URL, deliberately including the path. Do not configure
wildcard redirects. Leave the default recovery email template unchanged.

The recovery page removes the fragment from browser history, establishes the
session through Supabase, validates the user with `getUser()`, and checks
`is_admin()`. The Server Action repeats authentication and authorization before
updating the password. Successful updates sign out refresh sessions globally;
existing access tokens remain valid until their expiry as defined by Supabase.
The password is never included in a URL or application log. Auth pages send
no-referrer/no-store headers and are excluded from indexing. Direct visits
without an owner session and expired/malformed links show an error.

Request a **new** recovery email from the existing user's dashboard card after
configuration. The owner opens the email, enters and submits their own password,
then signs in at `/auth/login`. Never ask them to paste passwords or link tokens
into a chat. A successful live password change is a manual acceptance step;
unit tests deliberately use mock credentials and do not change a real password.

Validation: `node scripts/check-password-recovery.cjs`, `npm run test:protocol`,
`npm run lint`, `npm run build`, `npm audit --omit=dev`.

Rollback: revert the recovery commit and restore the preceding Site URL value.
No database migration, new owner, or role change is involved.
