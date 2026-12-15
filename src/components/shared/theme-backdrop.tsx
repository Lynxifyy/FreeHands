import { THEME_BACKDROP_CLASS } from "#/themes/color-themes";
import { cn } from "#/utils/utils";

/**
 * Decorative layer behind the app shell. Its paint comes from the injected
 * theme stylesheet (`.fh-theme-backdrop`), so switching themes updates it with
 * no React state and no flash. Purely visual: hidden from assistive tech and
 * click-through.
 */
export function ThemeBackdrop({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-testid="theme-backdrop"
      className={cn(
        THEME_BACKDROP_CLASS,
        "pointer-events-none fixed inset-0 -z-10",
        className,
      )}
    />
  );
}
