# Contrast acceptance — test controls

## Scope and measurement, 2026-12-16

The current app has one dark theme. The check reads the real root stylesheet
tokens and renders the actual unchecked Checkbox component on the server to
identify its plain border token. It computes sRGB relative luminance/contrast,
including alpha compositing for the Telegram panel (primary at 5%) and primary
button hover (primary at 80%). Comparisons use unrounded ratios.

Run `node scripts/check-test-contrast.cjs`.

The standard text tokens on background/card/Telegram surfaces and the primary
button text (including hover) pass 4.5:1. The checkbox's original border-input
token gives only 1.216:1 against the Telegram panel, and 1.289:1 against the page.
It fails the 3:1 control-boundary check. Reusing the existing muted-foreground
token for its normal border raises those values to 6.204:1 and 6.579:1. The golden
checked/focus state, label, consent value and event handling are unchanged. The
shared Checkbox is used in the Telegram result panel and waitlist form.

References: [text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
and [non-text/control contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).
Inactive controls are exempt; disabled opacity is not treated as a failed active
control. Low-contrast decorative card/button borders are not automatically
failures where visible text identifies the control.

This covers the named token combinations, not every rendered state or WCAG
requirement. Browser acceptance uses the existing marked QA result and confirms
the empty control and its focus remain visible. Consent must remain unchecked;
no Telegram request or new result session is required. Real screen-reader/mobile
acceptance, Tilda contrast, and a complete runtime style audit remain separate.

## Input and radio follow-up, 2026-12-16

The same measurement now renders the actual shared Input and an unchecked
RadioGroupItem inside its real RadioGroup context. Both originally failed the
boundary check at 1.289:1 against the page. Their normal borders now reuse
muted-foreground too: 6.579:1 on the page, 6.114:1 on cards. The expanded check
covers 21 combinations. Focus, selected, error, disabled and form behavior remain
unchanged. No global input/background token is changed.

The shared Input serves login/reset forms, phone/contact fields and waitlist;
the RadioGroupItem serves the waitlist tier choices. The read-only manual-copy
fallback on the result page also receives this boundary color by source inspection;
forcing a clipboard failure is not part of live acceptance. Native visual/focus
acceptance uses the empty waitlist page without entering contacts, changing tiers,
checking consent, submitting forms or touching authentication controls. This does
not establish live coverage of every form state or full WCAG conformance.
