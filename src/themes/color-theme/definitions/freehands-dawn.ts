import { createLightTheme } from "./_build";

/**
 * Warm light theme for daytime use. Like every other palette in this registry
 * the scale runs dark (50) to light (950): the semantic `--oh-*` tokens map
 * `--cool-grey-950` to the canvas background and `--cool-grey-100` to text,
 * so a light theme must put the darkest ink at the low end.
 */
export const freehandsDawn = createLightTheme({
  label: "FreeHands-Dawn",
  scale: {
    "--cool-grey-50": "#150C06",
    "--cool-grey-100": "#26180F",
    "--cool-grey-200": "#3C271A",
    "--cool-grey-300": "#523524",
    "--cool-grey-400": "#744B32",
    "--cool-grey-500": "#986342",
    "--cool-grey-600": "#BC7E57",
    "--cool-grey-700": "#D89B72",
    "--cool-grey-800": "#E9B894",
    "--cool-grey-900": "#F5D3B8",
    "--cool-grey-925": "#FCE7D6",
    "--cool-grey-950": "#FFF4EA",
    "--cool-grey-975": "#FFFBF7",
  },
  brand: {
    primary: "#E07A5F",
    accent: "#F2A65A",
    logo: "#E58B6E",
    // Darker than the dark themes' pastel reds so they clear 4.5:1 on the
    // cream surfaces this theme renders.
    statusError: "#B3261E",
    danger: "#A83A0C",
  },
  backdrop: {
    color: "#FFFBF7",
    image: [
      "radial-gradient(1000px 700px at 8% -10%, rgba(224,122,95,0.16), transparent 60%)",
      "radial-gradient(880px 640px at 100% 0%, rgba(242,166,90,0.14), transparent 58%)",
      "radial-gradient(760px 560px at 50% 120%, rgba(255,214,165,0.30), transparent 62%)",
    ].join(", "),
  },
});
