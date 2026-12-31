import type { AgentServerUICssVariableName } from "#/styles/agent-server-ui-style-scope";

export type ColorThemeKey =
  | "openhands-deepsea"
  | "openhands-neutral"
  | "openhands-neo"
  | "light-plus"
  | "solarized-light"
  | "freehands-aurora"
  | "freehands-sakura"
  | "freehands-neon"
  | "freehands-dawn"
  | "freehands-phosphor"
  | "freehands-ember";

export type ColorThemeAppearance = "dark" | "light";

/**
 * Optional decorative backdrop painted behind the app shell.
 *
 * Themes are more than a palette: a soft set of glows or a faint grid gives the
 * canvas depth without dimming the content. Everything is expressed as CSS so
 * it can be emitted from the same injected stylesheet as the palette and survive
 * the pre-hydration bootstrap.
 */
export interface ColorThemeBackdrop {
  /** Layered `background-image` (radial/linear gradients, patterns). */
  image: string;
  /** Base color painted under the image. */
  color?: string;
  /** CSS `background-size`. Defaults to `cover`. */
  size?: string;
  /** CSS `background-position`. Defaults to `center`. */
  position?: string;
  /** CSS `background-repeat`. Defaults to `no-repeat`. */
  repeat?: string;
  /** Opacity of the whole backdrop layer (0–1). Defaults to 1. */
  opacity?: number;
}

export interface ColorThemeDefinition {
  label: string;
  appearance: ColorThemeAppearance;
  /** Overrides for --cool-grey-* CSS custom properties (our semantic scale) */
  scale: Record<string, string>;
  /**
   * Overrides for --heroui-* CSS custom properties.
   * HeroUI stores colors as space-separated HSL channels ("H S% L%") so Tailwind
   * utilities like bg-default-200 resolve to hsl(var(--heroui-default-200)).
   * These vars are set by the heroui() plugin on :root, [data-theme=dark] at
   * build time, so they must be overridden at the same or lower specificity
   * from a later stylesheet to pick up theme changes at runtime.
   */
  heroui: Record<string, string>;
  /** Overrides for --oh-* semantic tokens such as brand / button colors. */
  tokens?: Partial<Record<AgentServerUICssVariableName, string>>;
  /** Optional decorative backdrop rendered behind the app shell. */
  backdrop?: ColorThemeBackdrop;
}
