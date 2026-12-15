import { createDarkTheme } from "./_build";

/** Violet-blue dark theme: cool, high-contrast, easy on long sessions. */
export const freehandsAurora = createDarkTheme({
  label: "FreeHands-Aurora",
  scale: {
    "--cool-grey-50": "#F4F6FF",
    "--cool-grey-100": "#E9EDFF",
    "--cool-grey-200": "#D6DDFF",
    "--cool-grey-300": "#B7C2FA",
    "--cool-grey-400": "#909DF0",
    "--cool-grey-500": "#6E7BE0",
    "--cool-grey-600": "#5561C4",
    "--cool-grey-700": "#414CA3",
    "--cool-grey-800": "#2E3680",
    "--cool-grey-900": "#1D2359",
    "--cool-grey-925": "#151A42",
    "--cool-grey-950": "#0B0E26",
    "--cool-grey-975": "#050614",
  },
  brand: {
    primary: "#7C8CFF",
    accent: "#A78BFA",
    logo: "#8FA2FF",
    danger: "#FF9C93",
  },
  backdrop: {
    color: "#050614",
    image: [
      "radial-gradient(1100px 760px at 12% -12%, rgba(124,140,255,0.26), transparent 62%)",
      "radial-gradient(900px 680px at 98% 4%, rgba(167,139,250,0.20), transparent 58%)",
      "radial-gradient(820px 620px at 55% 118%, rgba(56,189,248,0.14), transparent 62%)",
    ].join(", "),
  },
});
