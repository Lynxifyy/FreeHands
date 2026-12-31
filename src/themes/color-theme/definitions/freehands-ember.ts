import { createDarkTheme } from "./_build";

/**
 * Ember theme: warm charcoal with a low furnace glow along the bottom edge.
 *
 * The scale stays neutral-warm so long-form code and diffs keep their
 * legibility; all of the heat lives in the brand accents and the backdrop.
 */
export const freehandsEmber = createDarkTheme({
  label: "FreeHands-Ember",
  scale: {
    "--cool-grey-50": "#FFF7F3",
    "--cool-grey-100": "#FBE9E1",
    "--cool-grey-200": "#EFD3C7",
    "--cool-grey-300": "#D9B7A8",
    "--cool-grey-400": "#B99A8B",
    "--cool-grey-500": "#8E7669",
    "--cool-grey-600": "#6B5A50",
    "--cool-grey-700": "#4E423B",
    "--cool-grey-800": "#332B27",
    "--cool-grey-900": "#221C19",
    "--cool-grey-925": "#1A1513",
    "--cool-grey-950": "#120F0D",
    "--cool-grey-975": "#0A0807",
  },
  brand: {
    primary: "#FF7A45",
    accent: "#FFB86B",
    logo: "#FFD9A8",
    statusError: "#FFB4A8",
    danger: "#FF8A80",
  },
  backdrop: {
    color: "#0A0807",
    image: [
      "radial-gradient(1200px 640px at 50% 118%, rgba(255,122,69,0.22), transparent 64%)",
      "radial-gradient(760px 520px at 8% -10%, rgba(255,184,107,0.12), transparent 60%)",
      "radial-gradient(900px 560px at 100% 10%, rgba(255,90,60,0.10), transparent 62%)",
      "linear-gradient(160deg, rgba(255,184,107,0.04), transparent 55%)",
    ].join(", "),
    size: "auto, auto, auto, auto",
    repeat: "no-repeat, no-repeat, no-repeat, no-repeat",
  },
});
