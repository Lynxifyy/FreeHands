import { createDarkTheme } from "./_build";

/**
 * Phosphor CRT theme: near-black green glass with a scanline backdrop.
 *
 * The backdrop is the point — soft tube glow plus horizontal scanlines and a
 * faint cell grid — so the canvas reads like a terminal without tinting the
 * text far enough to hurt contrast.
 */
export const freehandsPhosphor = createDarkTheme({
  label: "FreeHands-Phosphor",
  scale: {
    "--cool-grey-50": "#EAFBF0",
    "--cool-grey-100": "#CFF5DE",
    "--cool-grey-200": "#A6E9C2",
    "--cool-grey-300": "#78D6A2",
    "--cool-grey-400": "#4FC186",
    "--cool-grey-500": "#33A96E",
    "--cool-grey-600": "#268A59",
    "--cool-grey-700": "#1F6C47",
    "--cool-grey-800": "#185238",
    "--cool-grey-900": "#113B29",
    "--cool-grey-925": "#0B2A1E",
    "--cool-grey-950": "#061A13",
    "--cool-grey-975": "#03100B",
  },
  brand: {
    primary: "#3DDC84",
    accent: "#7CFFB2",
    logo: "#A8FFC9",
    statusError: "#FFB4A8",
    danger: "#FF8A80",
  },
  backdrop: {
    color: "#03100B",
    image: [
      "radial-gradient(1100px 720px at 50% -18%, rgba(61,220,132,0.20), transparent 62%)",
      "radial-gradient(820px 600px at 100% 108%, rgba(124,255,178,0.12), transparent 60%)",
      "repeating-linear-gradient(0deg, rgba(168,255,201,0.05) 0px, rgba(168,255,201,0.05) 1px, transparent 1px, transparent 4px)",
      "linear-gradient(rgba(168,255,201,0.045) 1px, transparent 1px)",
      "linear-gradient(90deg, rgba(168,255,201,0.045) 1px, transparent 1px)",
    ].join(", "),
    size: "auto, auto, auto, 48px 48px, 48px 48px",
    repeat: "no-repeat, no-repeat, repeat, repeat, repeat",
  },
});
