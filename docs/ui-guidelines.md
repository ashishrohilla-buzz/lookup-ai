# UI Guidelines

**Status:** Authoritative · **Phase:** 1 (spec) → design system in **Phase 4** · **Last reviewed:** 2026-07-31

Next.js 15 App Router, React 19, Tailwind CSS v4. Accessibility requirements are
in [`accessibility.md`](./accessibility.md) and are not optional.

**Today the dashboard is a single placeholder page.** This document is what
Phase 4 implements.

---

## 1. Server Components by default

`'use client'` is opt-in and must be justified. Shipping less JavaScript is the
default, not an optimisation.

```mermaid
graph TB
    RSC["Server Component (default)<br/>data fetching · secrets · heavy deps"]
    CLIENT["Client Component ('use client')<br/>state · effects · event handlers · browser APIs"]
    RSC -->|passes serialisable props| CLIENT
    CLIENT -.->|cannot import| RSC
```

| Use a Server Component when                 | Use a Client Component when        |
| ------------------------------------------- | ---------------------------------- |
| Fetching data                               | You need `useState` / `useReducer` |
| Reading configuration or a session          | You need `useEffect`               |
| Rendering static or server-derived content  | You need an event handler          |
| Using a heavy formatting or parsing library | You need a browser API             |

### Push the boundary down

```tsx
// ✗ the whole page becomes client-side because one button is interactive
'use client';
export default function PagesScreen({ pages }: Props) { … }

// ✓ the page stays a Server Component; only the interactive leaf is client
export default async function PagesScreen() {
  const pages = await listPages();
  return (
    <PageTable pages={pages}>
      <ExportButton />   {/* the only 'use client' component */}
    </PageTable>
  );
}
```

Rules:

- A `'use client'` file marks the **entire subtree** below it as client. Put the
  directive as deep as possible.
- Never pass a function, a class instance or a `Date`-bearing object across the
  boundary unless it serialises. Prefer primitives and plain objects.
- **Never** pass a secret or a full config object into a client component — it
  ends up in the browser bundle.

---

## 2. Design tokens — the load-bearing rule

**Components consume _semantic_ tokens. Never raw palette steps.**

```tsx
// ✗ a raw palette step cannot change per theme
<p className="text-brand-600">…</p>

// ✓ the semantic token resolves per theme
<p className="text-accent">…</p>
```

This is not stylistic. `text-brand-600` measured **3.86:1** against the dark
surface — below the WCAG AA minimum of 4.5:1 — and a raw step has no mechanism to
differ between themes. `--color-accent` resolves to `brand-700` in light
(6.83:1) and `brand-400` in dark (7.58:1).

| Layer        | Example                                                                               | Who uses it               |
| ------------ | ------------------------------------------------------------------------------------- | ------------------------- |
| **Palette**  | `--color-brand-600`                                                                   | Only the theme definition |
| **Semantic** | `--color-accent`, `--color-surface`, `--color-content-muted`, `--color-border-subtle` | Every component           |

Adding a colour means adding a semantic token and defining it for both themes.
A component that needs a palette step directly is a signal the semantic layer is
missing something.

### Theming

Tailwind v4 is configured in CSS, not JavaScript. Tokens live in `@theme`; dark
mode re-points the semantic layer only.

```css
@theme {
  --color-surface: var(--color-white);
  --color-content: oklch(0.22 0.01 260);
  --color-accent: var(--color-brand-700); /* AA in light */
}

@layer base {
  .dark {
    --color-surface: oklch(0.18 0.008 260);
    --color-content: oklch(0.96 0.003 260);
    --color-accent: var(--color-brand-400); /* AA in dark */
  }
}
```

Because components reference the semantic layer, **no component needs a `dark:`
variant for colour.** That is the entire payoff.

`oklch` is used deliberately: it is perceptually uniform, so a ramp has even
lightness steps and contrast is predictable.

Theme selection supports both an explicit class (`.dark` / `.light`) and
`prefers-color-scheme`, so an explicit user choice wins over the OS.

---

## 3. Component design

```tsx
export interface PageTableProps {
  /** Rows to render. Readonly — the component never mutates its input. */
  readonly pages: readonly PageSummary[];
  /** Called when a row is selected. Absent means rows are not selectable. */
  readonly onSelect?: (pageId: string) => void;
  readonly children?: ReactNode;
}

export function PageTable({ pages, onSelect, children }: PageTableProps): ReactNode {
  …
}
```

| Rule                                      | Detail                                                            |
| ----------------------------------------- | ----------------------------------------------------------------- |
| Props are `readonly` and explicitly typed | No `any`, no implicit `any` in handlers                           |
| Named function declarations               | Enforced by `react/function-component-definition`                 |
| Composition over configuration            | `children` and slots, not a 14-boolean API                        |
| No prop spreading of unknown props        | Leaks invalid attributes into the DOM                             |
| Semantic HTML first                       | `<button>`, `<table>`, `<nav>` before a `<div>` with ARIA         |
| One component per file                    | Named `kebab-case.tsx`                                            |
| Presentational by default                 | Data fetching belongs in a Server Component or a hook, not a leaf |

Components live in `packages/ui` when shared, in the app when route-specific. A
component with no app-specific knowledge belongs in the package.

`packages/ui` ships **TypeScript source** (just-in-time), so Tailwind's scanner
can see its class names and `'use client'` directives survive intact.

---

## 4. Data fetching

| Pattern                      | Use                                                        |
| ---------------------------- | ---------------------------------------------------------- |
| Server Component `await`     | The default for reads                                      |
| Server Action                | Mutations from a form                                      |
| Route Handler + client fetch | Only for genuinely client-driven interaction (live search) |
| Streaming with `<Suspense>`  | Slow sections, especially AI output                        |

```tsx
// Parallel, not sequential: two independent awaits in series double the latency
// for no reason. This is the most common App Router performance mistake.
const [project, pages] = await Promise.all([getProject(id), listPages(id)]);
```

| Concern      | Rule                                                                  |
| ------------ | --------------------------------------------------------------------- |
| Caching      | Explicit. Never rely on a framework default you have not read         |
| Revalidation | Tag-based, invalidated by the mutation that changes the data          |
| Errors       | An `error.tsx` per segment, so one failure does not blank the page    |
| Loading      | A `loading.tsx` or `<Suspense>` with a skeleton matching final layout |
| Empty states | Designed, not an accident. Every list has one                         |

Four states per data-driven view — loading, empty, error, populated — and all
four are designed. Omitting the empty state is the most common gap.

---

## 5. State management

Escalate only when the simpler option genuinely fails:

1. **Derived from props or the URL** — no state at all. Preferred.
2. **`useState`** — local, ephemeral.
3. **URL search params** — filters, sorting, pagination, tabs.
4. **Server state** — the database, via Server Components.
5. **Context** — cross-cutting and rarely changing (theme, current organisation).
6. **A client store** — only with a written justification.

**Filters, sort order and pagination belong in the URL.** It makes views
shareable, bookmarkable and back-button-correct for free — which matters
enormously for an analytics product where people share findings.

No global client store is planned. Server Components plus URL state cover our
needs; introducing one is a reviewed decision.

---

## 6. Forms

| Aspect              | Decision                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| Submission          | Server Actions with progressive enhancement — works before hydration                                          |
| Validation          | **One schema**, shared client and server. Client validation is UX; server validation is the security boundary |
| Errors              | Field-level, adjacent to the input, `aria-describedby`-linked                                                 |
| Pending state       | `useFormStatus`; disable submit and show progress                                                             |
| Optimistic UI       | `useOptimistic` for fast, reversible actions only                                                             |
| Destructive actions | Confirmation naming the specific consequence, not "Are you sure?"                                             |

Never trust client validation. It is a convenience for the user, not a control.

---

## 7. Performance

Budgets are in [`performance.md`](./performance.md).

| Practice                                     | Why                                                           |
| -------------------------------------------- | ------------------------------------------------------------- |
| Server Components by default                 | The largest single lever on bundle size                       |
| `next/image` with explicit dimensions        | Prevents layout shift                                         |
| `next/font` self-hosted                      | No third-party request on the critical path; no GDPR question |
| Dynamic import for heavy client-only widgets | Charts, editors                                               |
| Virtualise long lists                        | Thousands of keyword rows are realistic                       |
| Stream slow sections                         | Especially AI responses                                       |
| No barrel imports from large libraries       | Defeats tree-shaking                                          |

Skeletons must match the final layout's dimensions. A skeleton of the wrong size
causes the layout shift it was meant to prevent.

---

## 8. Content from vendors and models

Both are **untrusted input** for rendering purposes.

| Source             | Rule                                                                    |
| ------------------ | ----------------------------------------------------------------------- |
| WordPress content  | `dangerouslySetInnerHTML` only after sanitisation with an allow-list    |
| LLM output         | Render as markdown through a sanitising renderer. **Never** as raw HTML |
| Vendor strings     | React escapes by default; do not defeat it                              |
| User-supplied URLs | Validate scheme; `rel="noopener noreferrer"` on external links          |

Model output can contain an injection payload that originated from a crawled
competitor page. Rendering it as HTML turns a prompt injection into stored XSS.

---

## 9. Layout and spacing

| Rule                           | Detail                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| Spacing from the scale         | Tailwind's scale; no arbitrary `mt-[13px]`                                           |
| `gap` over margins             | Flex/grid `gap` composes; sibling margins collapse unpredictably                     |
| Content width                  | `max-w-prose` for reading; wide only for tables and charts                           |
| Responsive                     | Mobile-first; `sm:` upward                                                           |
| `min-h-dvh` not `min-h-screen` | `dvh` accounts for mobile browser chrome                                             |
| Tables                         | Scroll horizontally inside their own container; the page body never scrolls sideways |
| Fixed heights                  | Avoid. Content changes length, especially when translated                            |

---

## 10. Charts and data visualisation

Deferred to Phase 4/16 but constrained now:

- Colour is never the only encoding — pair it with shape, label or pattern.
- Palettes come from tokens and must pass contrast against both surfaces.
- Every chart has an accessible alternative: a data table or a text summary.
- Axes are labelled with units. A number without a unit is not a data point.
- Never truncate a y-axis on a bar chart — it misrepresents magnitude.
- Charts are client components; import them dynamically.

---

## 11. Checklist for a new component

- [ ] Server Component unless interactivity requires otherwise
- [ ] `'use client'` is as deep in the tree as possible
- [ ] Props `readonly` and explicitly typed; no `any`
- [ ] **Semantic** tokens only; no raw palette step
- [ ] Renders correctly in light and dark without a `dark:` colour variant
- [ ] Semantic HTML; keyboard operable; visible focus
- [ ] Contrast verified against both surfaces
- [ ] Loading, empty and error states designed
- [ ] No secret or full config crosses to the client
- [ ] Vendor/model content sanitised before rendering
- [ ] Tested with accessible queries (`getByRole`)
- [ ] `axe` reports no violations
