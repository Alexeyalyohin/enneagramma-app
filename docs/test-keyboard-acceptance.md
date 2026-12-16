# Keyboard acceptance — test flow

## Reproduced on production, 2026-12-16

Native Chrome, existing desktop profile, direct `/test` with the marked
`utm_source=qa_keyboard_20261216`. No mouse activation of test answers.

Start was reachable with Tab and activated with Enter. Answer buttons and Back
had visible focus rings. From question 2, Tab reached Back and Space returned to
question 1. Back became disabled; the next Tab then moved to browser chrome and
Enter opened Chrome's tab-search popup instead of selecting an answer. Recovering
required cycling browser focus with F6. This is a focus-management defect, not a
failure of the answer buttons' Enter/Space support. The native AX focused-element
field continued reporting the address bar even while screenshots showed focused
page controls; screenshots and visible keyboard outcomes were used for this check.

## Fix

On an active step identity change (including Back, portrait and ready), focus the
step's existing title, rendered as an `h2` with `tabIndex=-1`. It does not add a
Tab stop. The next Tab reaches the first available answer/action. The stable
server question ID is used, so an ordinary rerender or an in-flight answer does
not refocus the title. No text, answer order, scoring or API behavior changes.

This follows the [React effect lifecycle](https://react.dev/reference/react/useEffect)
and [programmatic focus with negative tabindex](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/tabindex).

## Native regression acceptance

Reuse the marked existing QA session when reloading the deployment:

1. Question 1 heading receives focus after restoration; Tab reaches answer 1.
2. Select by Enter/Space; the next question heading receives focus.
3. Tab through answers to Back, Space to question 1, Tab to answer 1 without
   leaving the document. Shift+Tab between answer controls also works.
4. Finish the main and any clarification questions with keyboard only.
5. At portrait selection, the heading receives focus, Tab reaches the first
   description, and Space/Enter selects it.
6. Ready heading receives focus, Tab reaches the result button and Enter opens
   the completed result. Check visible focus on result actions without submitting
   any consent, opening Telegram or creating another retest session.

The reproduction is the initial failing acceptance case. Production build,
TypeScript/lint and protocol regressions are checked before deployment; the above
native regression is recorded in the workspace evidence after deployment. This
does not establish real screen-reader behavior, mobile Safari/Android/Telegram
browser behavior, full contrast acceptance or overall WCAG conformance.
