import { type ReactNode } from 'react';

import { PROJECT_NAME, PROJECT_PHASE, PROJECT_VERSION } from '@lookup-ai/shared';
import { PlaceholderPanel } from '@lookup-ai/ui';

/**
 * =============================================================================
 * Placeholder landing route
 * =============================================================================
 * This is NOT a dashboard screen. It exists so that Phase 0 has a verifiable
 * end-to-end path: Next.js renders -> Tailwind tokens apply -> a component from
 * `@lookup-ai/ui` mounts -> a constant from `@lookup-ai/shared` resolves. If
 * this page renders, the monorepo wiring is correct.
 *
 * Phase 4 replaces this file with the real authenticated dashboard shell.
 * =============================================================================
 */

export default function HomePage(): ReactNode {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-8 px-6 py-16">
      <header className="flex flex-col gap-3">
        {/* `text-accent`, not `text-brand-600`: the semantic token carries the
            per-theme palette step that keeps this readable in dark mode. */}
        <p className="text-accent text-sm font-medium tracking-widest uppercase">{PROJECT_PHASE}</p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">{PROJECT_NAME}</h1>
        <p className="text-content-muted max-w-prose text-lg">
          The foundation is in place. Applications, packages, tooling and quality gates are wired
          together — there is no business logic yet, and that is intentional.
        </p>
      </header>

      <PlaceholderPanel
        title="Foundation verified"
        description="This panel is rendered by @lookup-ai/ui, proving that workspace linking, TypeScript path resolution and Tailwind token inheritance all work."
      />

      <footer className="text-content-muted border-border-subtle border-t pt-6 text-sm">
        <p>
          Version {PROJECT_VERSION} · See{' '}
          <code className="bg-surface-muted rounded px-1.5 py-0.5 font-mono text-[0.85em]">
            docs/roadmap.md
          </code>{' '}
          for what comes next.
        </p>
      </footer>
    </main>
  );
}
