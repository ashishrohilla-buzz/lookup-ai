/**
 * Thrown when configuration is invalid or incomplete.
 *
 * A dedicated type — rather than a generic `Error` — so bootstrap code can
 * distinguish "the operator misconfigured this deployment", which must exit
 * non-zero immediately with an actionable message, from an ordinary runtime
 * fault that might be retried.
 */
export class ConfigurationError extends Error {
  /**
   * @param issues one human-readable message per invalid variable. Reporting
   *   every problem at once turns configuring a new environment into a single
   *   pass instead of a guess-fix-restart loop.
   */
  public constructor(public readonly issues: readonly string[]) {
    super(
      `Invalid configuration — ${String(issues.length)} problem(s) found:\n` +
        `${issues.map((issue) => `  - ${issue}`).join('\n')}\n\n` +
        'Compare your .env against .env.example, or run `pnpm env:check`.',
    );
    // Assigned here rather than as a class field: `name` is inherited from
    // Error, and a field declaration would need an `override` modifier for no
    // benefit.
    this.name = 'ConfigurationError';
    // Restores the prototype chain, which is lost when subclassing a built-in.
    // Without it, `instanceof ConfigurationError` returns false.
    Object.setPrototypeOf(this, ConfigurationError.prototype);
  }
}
