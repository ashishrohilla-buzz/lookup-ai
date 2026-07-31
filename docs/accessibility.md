# Accessibility

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

**Target: WCAG 2.2 Level AA.** Non-negotiable, gated in CI, and treated as a
correctness requirement rather than a polish item.

Component conventions are in [`ui-guidelines.md`](./ui-guidelines.md).

---

## 1. Why AA, and why now

| Reason     | Detail                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Legal      | EN 301 549 (EU), ADA Title III case law (US), AODA (Ontario). Enterprise procurement asks for a VPAT                                           |
| Commercial | Accessibility questionnaires appear in enterprise security reviews; failing one loses the deal                                                 |
| Cost       | Retrofitting is far more expensive than building it correctly — a keyboard trap found after a component is used in forty places is forty fixes |
| Quality    | Accessible markup is better markup. Semantic HTML, real labels and managed focus improve the product for everyone                              |

Doing it in Phase 1 is the cheap moment. The design system does not exist yet, so
there is nothing to retrofit.

---

## 2. Automated vs. manual

Automated tooling catches roughly **30–40%** of real WCAG issues. It cannot judge
whether alt text is meaningful, whether focus order is logical, or whether an
error message explains how to fix the problem.

| Check                     | Tool                                   | When                 |
| ------------------------- | -------------------------------------- | -------------------- |
| Violations in components  | `axe-core` via Testing Library         | Every PR (CI)        |
| Violations in journeys    | `@axe-core/playwright`                 | Every PR (Phase 4)   |
| Contrast of tokens        | Computed check in CI                   | Every PR             |
| Keyboard-only walkthrough | Human                                  | Per feature          |
| Screen reader             | Human — NVDA/Firefox, VoiceOver/Safari | Per feature          |
| Zoom to 200% / 400%       | Human                                  | Per feature          |
| Full audit                | External specialist                    | Before GA (Phase 20) |

CI failing on an `axe` violation is the floor, not the goal.

---

## 3. Colour and contrast

Contrast is **measured**, not eyeballed. This is where the token architecture pays
off.

| Requirement                              | Ratio |
| ---------------------------------------- | ----- |
| Body text                                | 4.5:1 |
| Large text (≥ 18.66px bold or ≥ 24px)    | 3:1   |
| UI components and graphical objects      | 3:1   |
| Focus indicator against adjacent colours | 3:1   |

### Measured values

Verified by computing OKLCH → linear sRGB → WCAG relative luminance:

| Foreground             | Background              | Ratio      | AA              |
| ---------------------- | ----------------------- | ---------- | --------------- |
| `content`              | `surface` (light)       | 17.31:1    | ✅              |
| `content-muted`        | `surface` (light)       | 5.51:1     | ✅              |
| `content-muted`        | `surface-muted` (light) | 5.05:1     | ✅              |
| `content`              | `surface` (dark)        | 16.74:1    | ✅              |
| `content-muted`        | `surface` (dark)        | 7.31:1     | ✅              |
| `content-muted`        | `surface-muted` (dark)  | 6.56:1     | ✅              |
| `accent` → `brand-700` | `surface` (light)       | 6.83:1     | ✅              |
| `accent` → `brand-400` | `surface` (dark)        | 7.58:1     | ✅              |
| ~~`brand-600`~~        | `surface` (dark)        | **3.86:1** | ❌ **rejected** |

That last row is why `--color-accent` exists. `brand-600` passes in light
(4.87:1) and fails in dark — a **raw palette step cannot be theme-correct**, so
brand-coloured text must go through a semantic token.

### Rules

- Colour is **never** the only means of conveying information. Pair it with text,
  an icon, or a pattern — 8% of men have a colour vision deficiency, and status
  indicators are the usual offender.
- Any new token is contrast-checked against **both** surfaces before merge.
- Disabled controls are exempt from contrast minima but must still be
  distinguishable from enabled ones by more than colour alone.

---

## 4. Keyboard

Every interactive element must be reachable and operable by keyboard alone. This
is the highest-value single check.

| Key                 | Expected                                                         |
| ------------------- | ---------------------------------------------------------------- |
| `Tab` / `Shift+Tab` | Move forward/back in a logical order matching the visual order   |
| `Enter`             | Activate a button or link                                        |
| `Space`             | Activate a button; toggle a checkbox                             |
| `Escape`            | Close a dialog, popover or menu — returning focus to the trigger |
| Arrows              | Move within a composite widget (menu, tabs, grid)                |
| `Home` / `End`      | First / last item in a composite widget                          |

Requirements:

- **Never remove focus outlines.** Restyle them if needed; `outline: none` with no
  replacement is the single most common accessibility defect on the web.
- Focus is visible with ≥ 3:1 contrast. The current base style is a 2px
  `brand-500` ring with a 2px offset.
- **No keyboard traps.** Focus must always be able to leave a component.
- Skip link to main content as the first focusable element.
- Custom controls must implement the full expected key set — which is the reason
  to prefer a native `<button>`.

### Focus management

| Situation                        | Behaviour                                               |
| -------------------------------- | ------------------------------------------------------- |
| Dialog opens                     | Focus moves into it; focus is **trapped** while open    |
| Dialog closes                    | Focus returns to the element that opened it             |
| Route change                     | Focus moves to the main heading; announce the new page  |
| Content inserted after an action | Focus moves to it, or it is announced via a live region |
| Item deleted from a list         | Focus moves to a sensible neighbour, never to `<body>`  |

Losing focus to `<body>` after an action strands a keyboard user at the top of
the page. It is easy to introduce and easy to miss.

---

## 5. Semantic HTML

The cheapest accessibility win: use the element that already means what you mean.

```tsx
// ✗ needs role, tabIndex, and both key handlers to approximate a button — and
// still will not match native behaviour (form submission, :active, forced colours)
<div onClick={handleClick}>Connect</div>

// ✓
<button type="button" onClick={handleClick}>Connect</button>
```

| Need           | Element                                                   |
| -------------- | --------------------------------------------------------- |
| Action         | `<button type="button">`                                  |
| Navigation     | `<a href>` — via `next/link`                              |
| Form field     | `<input>` / `<select>` / `<textarea>` with a `<label>`    |
| Tabular data   | `<table>` with `<th scope>`                               |
| Page regions   | `<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>`      |
| Grouped fields | `<fieldset>` + `<legend>`                                 |
| Expandable     | `<details>`/`<summary>`, or a button with `aria-expanded` |

**One `<main>` per page. One `<h1>` per page.** Heading levels never skip — an
`<h4>` after an `<h2>` breaks screen-reader navigation, which is how many users
scan a page.

Buttons always carry an explicit `type`: the default is `submit`, which
accidentally submits forms.

---

## 6. ARIA

**The first rule of ARIA is not to use ARIA.** A native element with correct
semantics beats any amount of ARIA.

| Do                                                                           | Don't                                                                              |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Use ARIA to fill genuine gaps (`aria-live`, `aria-expanded`, `aria-current`) | Add `role="button"` to a `<div>`                                                   |
| Label icon-only controls with `aria-label`                                   | Add `aria-label` to something that already has a visible label                     |
| Follow a documented APG pattern completely                                   | Implement half a pattern                                                           |
| Use `aria-describedby` for hints and errors                                  | Use `title` as a label — it is invisible to touch and unreliable to screen readers |

Bad ARIA is worse than none: `role="button"` on a `<div>` announces "button" to a
screen reader while remaining unreachable by keyboard — the user is told they can
activate something they cannot reach.

### Live regions

```tsx
// Status messages must be announced without stealing focus.
<div role="status" aria-live="polite" className="sr-only">
  {message}
</div>
```

`polite` for status, `assertive` only for genuine errors. The container must exist
in the DOM **before** the message is inserted, or it will not be announced.

---

## 7. Forms

| Rule                                | Detail                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------ |
| Every input has a visible `<label>` | Placeholders are not labels — they vanish on input and fail contrast     |
| Programmatic association            | `<label htmlFor>` or wrapping                                            |
| Required fields                     | `required` **and** a visible indicator; not colour alone                 |
| Errors                              | Adjacent to the field, linked by `aria-describedby`, with `aria-invalid` |
| Error text explains the fix         | "Enter a date after 1 January 2026", not "Invalid"                       |
| Error summary                       | At the top for long forms, linking to each field                         |
| Autocomplete                        | Correct `autocomplete` tokens on personal fields                         |
| No timeouts                         | Or a warning with the ability to extend (WCAG 2.2 §2.2.1)                |

### WCAG 2.2 additions worth noting

| Criterion                       | Requirement                                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 2.4.11 Focus Not Obscured       | A focused element must not be hidden behind a sticky header — a real risk with our planned sticky table headers |
| 2.5.7 Dragging Movements        | Any drag interaction needs a single-pointer alternative                                                         |
| 2.5.8 Target Size (Minimum)     | 24×24 CSS px minimum, or adequate spacing                                                                       |
| 3.3.7 Redundant Entry           | Do not ask for the same information twice in a flow                                                             |
| 3.3.8 Accessible Authentication | No cognitive test (e.g. transcription puzzles); allow paste into password fields                                |

"Allow paste into password fields" is worth calling out explicitly: blocking it
breaks password managers and makes users choose weaker passwords.

---

## 8. Motion and zoom

| Rule                                  | Detail                                                             |
| ------------------------------------- | ------------------------------------------------------------------ |
| Respect `prefers-reduced-motion`      | Already honoured for `scroll-behavior`; extend to every transition |
| No auto-playing motion over 5 seconds | Without a pause control                                            |
| Nothing flashes more than 3×/second   | Seizure risk                                                       |
| Usable at 200% zoom                   | No loss of content or function                                     |
| Reflows at 320px width                | No horizontal scrolling of the page body                           |
| Text resizes to 200%                  | Use relative units; avoid fixed heights on text containers         |

---

## 9. Images, icons and charts

| Content            | Requirement                                             |
| ------------------ | ------------------------------------------------------- |
| Informative image  | `alt` describing the information, not the picture       |
| Decorative image   | `alt=""` — present but empty, so it is skipped          |
| Icon-only button   | `aria-label` with the action                            |
| Icon beside text   | `aria-hidden="true"` on the icon; the text is the label |
| Chart              | Accessible alternative: a data table or a text summary  |
| Screenshot in docs | Meaningful alt text                                     |

Charts are the hardest case in an analytics product. Every visualisation ships
with a table or summary alternative — which also serves users who want to copy
the numbers.

---

## 10. Testing

```ts
import { axe } from 'vitest-axe';

it('has no accessibility violations', async () => {
  const { container } = render(<ConnectIntegrationForm />);
  expect(await axe(container)).toHaveNoViolations();
});

it('is operable by keyboard alone', async () => {
  render(<ConnectIntegrationForm />);
  await user.tab();
  expect(screen.getByLabelText('Site URL')).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Connect' })).toHaveFocus();
});
```

Querying by role and accessible name does double duty: the test fails if the
control is not exposed to assistive technology. That is why
[`testing.md`](./testing.md) mandates accessible queries over test ids.

### Manual pass per feature

- [ ] Complete the flow with the keyboard only
- [ ] Complete it with a screen reader; every control announces its name, role and state
- [ ] Zoom to 200%; nothing is cut off or overlapping
- [ ] Narrow to 320px; no horizontal page scroll
- [ ] Check focus is never obscured by a sticky element
- [ ] Force dark mode and re-check contrast
- [ ] Enable `prefers-reduced-motion` and confirm animation stops

---

## 11. Checklist for a new component

- [ ] Native semantic elements used where they exist
- [ ] Keyboard operable; focus visible at ≥ 3:1
- [ ] Focus managed on open, close and delete
- [ ] Contrast verified against light **and** dark surfaces
- [ ] Information not conveyed by colour alone
- [ ] Labels programmatically associated; errors linked and explain the fix
- [ ] ARIA only where a native element cannot do the job
- [ ] Live regions for asynchronous status
- [ ] Motion respects `prefers-reduced-motion`
- [ ] Targets ≥ 24×24 px
- [ ] `axe` clean
- [ ] Tested with `getByRole` / `getByLabelText`
