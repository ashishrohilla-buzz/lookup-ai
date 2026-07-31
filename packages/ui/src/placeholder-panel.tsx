import { type ReactNode } from 'react';

/**
 * =============================================================================
 * PlaceholderPanel
 * =============================================================================
 * A deliberately minimal presentational component. Its job is to prove that the
 * monorepo is wired correctly: that this package resolves from the dashboard,
 * that TypeScript types cross the package boundary, and that Tailwind's class
 * scanner reaches source inside `packages/ui`.
 *
 * It is also the reference example for how every component in this library is
 * written:
 *   * a Server Component by default (no 'use client'), because interactivity is
 *     opt-in — shipping less JavaScript is the default, not an optimisation,
 *   * props are `readonly` and explicitly typed; no `any`, no prop spreading,
 *   * colours come from semantic tokens, never literal hex values,
 *   * semantic HTML and heading levels, so it is accessible without needing ARIA
 *     patched on afterwards.
 * =============================================================================
 */

export interface PlaceholderPanelProps {
  /** Short heading. Rendered as an `<h2>`; the page owns the `<h1>`. */
  readonly title: string;
  /** One or two sentences of supporting copy. */
  readonly description: string;
  /** Optional trailing content (a badge, a link). Kept as `ReactNode` rather
   *  than a specific element type so callers are not boxed in. */
  readonly action?: ReactNode;
}

export function PlaceholderPanel({ title, description, action }: PlaceholderPanelProps): ReactNode {
  return (
    // No `aria-labelledby` here: it would require a globally unique id, and
    // `useId()` is unavailable in a Server Component. A heading inside the
    // section already gives assistive technology the structure it needs.
    <section className="border-border-subtle bg-surface-muted flex flex-col gap-3 rounded-xl border p-6">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      <p className="text-content-muted max-w-prose text-sm leading-relaxed">{description}</p>
      {/* Rendered only when provided: an empty wrapper element would still
          occupy layout space and add noise to the accessibility tree. */}
      {action !== undefined && <div className="pt-1">{action}</div>}
    </section>
  );
}
