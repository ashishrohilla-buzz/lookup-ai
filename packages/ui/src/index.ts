/**
 * =============================================================================
 * @lookup-ai/ui — public entry point
 * =============================================================================
 * The single import path for every shared component: consumers write
 * `import { X } from '@lookup-ai/ui'`, never a deep path into `src/`. That keeps
 * the internal file layout free to change without breaking any app.
 *
 * STYLING CONTRACT
 *   Components style themselves with Tailwind utilities that reference the
 *   SEMANTIC tokens defined by the consuming app (`--color-surface`,
 *   `--color-content`, `--color-brand-*`; see apps/dashboard/src/app/globals.css).
 *   No component hard-codes a colour, and no component ships its own stylesheet
 *   — so the same component renders correctly in light mode, dark mode, and any
 *   future theme without modification.
 *
 * PHASE 0 SCOPE
 *   One placeholder component, present only to prove the workspace wiring end
 *   to end. The real design system (Button, Input, Table, Card, Dialog, charts)
 *   lands in Phase 4, alongside the dashboard shell that needs it.
 * =============================================================================
 */

export { PlaceholderPanel, type PlaceholderPanelProps } from './placeholder-panel';
