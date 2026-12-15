import type { ColorThemeBackdrop, ColorThemeDefinition } from "../types";

/**
 * Shared palette keys every theme must define. Kept in one place so a new
 * theme is a compact palette + accent instead of a copy of the 13-entry scale
 * and the 30-entry HeroUI channel map.
 */
export interface ThemeScale {
  /** Allows the scale to satisfy `Record<string, string>` consumers. */
  [key: string]: string;
  "--cool-grey-50": string;
  "--cool-grey-100": string;
  "--cool-grey-200": string;
  "--cool-grey-300": string;
  "--cool-grey-400": string;
  "--cool-grey-500": string;
  "--cool-grey-600": string;
  "--cool-grey-700": string;
  "--cool-grey-800": string;
  "--cool-grey-900": string;
  "--cool-grey-925": string;
  "--cool-grey-950": string;
  "--cool-grey-975": string;
}

export interface ThemeBrand {
  /** Primary button / accent color (`--oh-color-primary`). */
  primary: string;
  /** Secondary accent (`--oh-accent`). */
  accent: string;
  /** Logo tint (`--oh-color-logo`). */
  logo: string;
  /**
   * Error red. Dark palettes need a lighter red than the shared default to
   * clear 4.5:1 against their modal and raised surfaces.
   */
  danger?: string;
  /** Status-error ink for the context meter track; lighter on deep palettes. */
  statusError?: string;
}

interface BuildThemeOptions {
  label: string;
  scale: ThemeScale;
  brand: ThemeBrand;
  /** Optional decorative backdrop behind the app shell. */
  backdrop?: ColorThemeBackdrop;
}

/** Convert `#rrggbb` to HeroUI's space-separated HSL channels. */
export function hexToHslChannels(hex: string): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;

  let hue = 0;
  if (delta !== 0) {
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }

  const saturation =
    delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));

  const round = (n: number) => Number(n.toFixed(2));
  return `${round(hue)} ${round(saturation * 100)}% ${round(lightness * 100)}%`;
}

function brandTokens(brand: ThemeBrand): ColorThemeDefinition["tokens"] {
  return {
    "--oh-color-primary": brand.primary,
    "--oh-accent": brand.accent,
    "--oh-color-logo": brand.logo,
    ...(brand.danger ? { "--oh-color-danger": brand.danger } : {}),
    ...(brand.statusError ? { "--oh-status-error": brand.statusError } : {}),
  };
}

/**
 * Semantic `--oh-*` tokens for a light palette. The base stylesheet defines
 * these on `:root` with dark values, and they are what `bg-canvas-base`,
 * `bg-surface`, and `text-foreground` resolve to, so a light theme must
 * override all of them — otherwise its HeroUI surfaces turn light while its
 * Tailwind surfaces stay dark. The light scale runs dark (50) to light (950),
 * the opposite of a dark palette, so these mappings mirror Light+.
 */
function lightSemanticTokens(
  scale: ThemeScale,
  brand: ThemeBrand,
): ColorThemeDefinition["tokens"] {
  const at = (key: keyof ThemeScale) => scale[key];
  const success = "#0F6B4A";
  const warning = "#7D4E00";
  return {
    ...brandTokens(brand),
    "--oh-color-base": at("--cool-grey-950"),
    "--oh-color-base-secondary": at("--cool-grey-925"),
    "--oh-color-basic": at("--cool-grey-400"),
    "--oh-color-content": at("--cool-grey-100"),
    "--oh-color-content-2": at("--cool-grey-50"),
    "--oh-color-tertiary": at("--cool-grey-900"),
    "--oh-color-tertiary-light": at("--cool-grey-300"),
    "--oh-background": at("--cool-grey-950"),
    "--oh-foreground": at("--cool-grey-100"),
    "--oh-contrast": at("--cool-grey-100"),
    "--oh-contrast-foreground": at("--cool-grey-950"),
    "--oh-surface": at("--cool-grey-925"),
    "--oh-surface-foreground": at("--cool-grey-100"),
    "--oh-surface-raised": at("--cool-grey-900"),
    // "Deep" means a stronger tint than the surface, not the lightest step.
    "--oh-surface-deep": at("--cool-grey-800"),
    "--oh-overlay": at("--cool-grey-950"),
    "--oh-overlay-foreground": at("--cool-grey-100"),
    "--oh-modal-title-foreground": at("--cool-grey-100"),
    "--oh-muted": at("--cool-grey-400"),
    "--oh-text-secondary": at("--cool-grey-300"),
    "--oh-text-tertiary": at("--cool-grey-400"),
    "--oh-text-dim": at("--cool-grey-500"),
    "--oh-text-subtle": at("--cool-grey-600"),
    "--oh-interactive-hover": at("--cool-grey-900"),
    "--oh-interactive-hover-low": at("--cool-grey-925"),
    "--oh-interactive-active": at("--cool-grey-900"),
    // A selected row is a light tint of the brand, never a dark grey step.
    "--oh-interactive-selected": "#F9E2DA",
    "--oh-context-window-foreground": at("--cool-grey-100"),
    "--oh-context-window-track-weight": "52%",
    "--oh-default": at("--cool-grey-800"),
    "--oh-default-foreground": at("--cool-grey-100"),
    "--oh-segment": at("--cool-grey-925"),
    "--oh-segment-foreground": at("--cool-grey-100"),
    "--oh-accent-foreground": "#FFFFFF",
    "--oh-border": at("--cool-grey-700"),
    "--oh-border-input": at("--cool-grey-600"),
    "--oh-border-subtle": at("--cool-grey-800"),
    "--oh-separator": at("--cool-grey-800"),
    "--oh-bg-dark": at("--cool-grey-950"),
    "--oh-bg-light": at("--cool-grey-925"),
    "--oh-bg-input": at("--cool-grey-950"),
    "--oh-bg-workspace": at("--cool-grey-975"),
    "--oh-bg-editor-sidebar": at("--cool-grey-925"),
    "--oh-bg-editor-active": at("--cool-grey-900"),
    "--oh-border-editor-sidebar": at("--cool-grey-700"),
    "--oh-text-editor-base": at("--cool-grey-500"),
    "--oh-text-editor-active": at("--cool-grey-100"),
    "--oh-success": success,
    "--oh-success-foreground": "#FFFFFF",
    "--oh-warning": warning,
    "--oh-warning-foreground": at("--cool-grey-50"),
    "--oh-danger": brand.danger ?? "#C0282D",
    "--oh-danger-foreground": "#FFFFFF",
    "--oh-feedback-error": brand.danger ?? "#C0282D",
    "--oh-feedback-success": success,
    "--oh-feedback-warning": warning,
    "--oh-status-success": success,
    "--oh-status-error": brand.statusError ?? "#C0282D",
  };
}

/**
 * HeroUI channel map for a scale where 50 is the darkest ink and 950 the
 * lightest surface (the layout both light and dark palettes use here). A
 * light theme only differs in the semantic `--oh-*` tokens, not in how the
 * grey scale maps onto HeroUI's background/foreground/content families.
 */
function herouiFromScale(
  hsl: (key: keyof ThemeScale) => string,
): ColorThemeDefinition["heroui"] {
  return {
    "--heroui-background": hsl("--cool-grey-950"),
    "--heroui-background-foreground": hsl("--cool-grey-50"),
    "--heroui-foreground-50": hsl("--cool-grey-975"),
    "--heroui-foreground-100": hsl("--cool-grey-950"),
    "--heroui-foreground-200": hsl("--cool-grey-900"),
    "--heroui-foreground-300": hsl("--cool-grey-800"),
    "--heroui-foreground-400": hsl("--cool-grey-700"),
    "--heroui-foreground-500": hsl("--cool-grey-600"),
    "--heroui-foreground-600": hsl("--cool-grey-500"),
    "--heroui-foreground-700": hsl("--cool-grey-400"),
    "--heroui-foreground-800": hsl("--cool-grey-300"),
    "--heroui-foreground-900": hsl("--cool-grey-200"),
    "--heroui-foreground": hsl("--cool-grey-300"),
    "--heroui-content1": hsl("--cool-grey-925"),
    "--heroui-content1-foreground": hsl("--cool-grey-100"),
    "--heroui-content2": hsl("--cool-grey-900"),
    "--heroui-content2-foreground": hsl("--cool-grey-100"),
    "--heroui-content3": hsl("--cool-grey-800"),
    "--heroui-content3-foreground": hsl("--cool-grey-200"),
    "--heroui-content4": hsl("--cool-grey-700"),
    "--heroui-content4-foreground": hsl("--cool-grey-300"),
    "--heroui-default-50": hsl("--cool-grey-975"),
    "--heroui-default-100": hsl("--cool-grey-950"),
    "--heroui-default-200": hsl("--cool-grey-900"),
    "--heroui-default-300": hsl("--cool-grey-800"),
    "--heroui-default-400": hsl("--cool-grey-700"),
    "--heroui-default-500": hsl("--cool-grey-600"),
    "--heroui-default-600": hsl("--cool-grey-500"),
    "--heroui-default-700": hsl("--cool-grey-400"),
    "--heroui-default-800": hsl("--cool-grey-300"),
    "--heroui-default-900": hsl("--cool-grey-200"),
    "--heroui-default-foreground": hsl("--cool-grey-50"),
    "--heroui-default": hsl("--cool-grey-700"),
  };
}

/** Build a dark theme: HeroUI's channels are derived from the scale. */
export function createDarkTheme({
  label,
  scale,
  brand,
  backdrop,
}: BuildThemeOptions): ColorThemeDefinition {
  const hsl = (key: keyof ThemeScale) => hexToHslChannels(scale[key]);

  return {
    label,
    appearance: "dark",
    scale,
    tokens: brandTokens(brand),
    heroui: herouiFromScale(hsl),
    ...(backdrop ? { backdrop } : {}),
  };
}

/** Build a light theme: same scale orientation, light semantic tokens. */
export function createLightTheme({
  label,
  scale,
  brand,
  backdrop,
}: BuildThemeOptions): ColorThemeDefinition {
  const hsl = (key: keyof ThemeScale) => hexToHslChannels(scale[key]);

  return {
    label,
    appearance: "light",
    scale,
    tokens: lightSemanticTokens(scale, brand),
    heroui: herouiFromScale(hsl),
    ...(backdrop ? { backdrop } : {}),
  };
}
