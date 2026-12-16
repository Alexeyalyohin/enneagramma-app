# Waitlist form accessibility associations

## Problems and change, 2026-12-16

The visible tier prompt did not name the RadioGroup. The phone/email errors were
visually nearby but had no description IDs associated with their inputs. Email
had no invalid-state annotation. The controlled phone field omitted field.ref,
so the form controller could not target it for its normal error-focus behavior.

Reuse the existing visible tier prompt through aria-labelledby. Existing phone
and email errors have stable IDs and role=alert; each erroneous input references
only its current error with aria-describedby and aria-invalid. Corrected/clean
states have no dangling error references. Phone forwards the controller ref and
the required/description attributes to the actual Input. Its required state now
matches the existing schema; the form retains noValidate and existing validation.

No wording, validation schema, consent, API payload or submission handler changes.
Auth forms already use linked labels; the reset form already references its
password-help text and uses an alert. No authentication UI was automated.

## Local acceptance

`node scripts/check-waitlist-accessibility.cjs` renders the actual form and shared
controls, substituting only React Hook Form's state/Controller wrapper to avoid
submitting contacts or consent. The actual configured Zod resolver produces the
synthetic empty-phone/invalid-email errors. The test verifies the group's visible
label reference, required phone, Controller ref propagation, both error reference
graphs/alerts and recovery without stale descriptions. API calls/submission are
forbidden. The ref wiring check does not claim a live browser focus-on-error run.

The contrast regression, lint, production build/TypeScript and dependency audit
are checked separately. Native browser acceptance reads the empty hosted form's
accessibility tree and checks its named group/required phone without submitting
the form or checking consent. Real screen-reader announcement, live invalid-submit
focus, mobile behavior and overall WCAG conformance remain separate acceptance.

Sources: [W3C radio group pattern](https://www.w3.org/WAI/ARIA/apg/patterns/radio/),
[form error associations](https://www.w3.org/WAI/tutorials/forms/notifications/),
[React Hook Form Controller](https://react-hook-form.com/docs/usecontroller/controller).
