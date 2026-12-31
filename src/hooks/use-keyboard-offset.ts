import React from "react";

/**
 * Tracks the on-screen virtual keyboard height via `window.visualViewport`
 * and exposes it as `--oh-keyboard-offset` on `:root` so the chat composer
 * rises cleanly to the keyboard's top edge while typing.
 */
export function useKeyboardOffset(): number {
  const [offset, setOffset] = React.useState(0);

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) {
      return undefined;
    }

    const vv = window.visualViewport;
    const update = () => {
      const keyboardHeight = Math.max(
        0,
        Math.round(window.innerHeight - vv.height - vv.offsetTop),
      );
      setOffset(keyboardHeight);
      document.documentElement.style.setProperty(
        "--oh-keyboard-offset",
        `${keyboardHeight}px`,
      );
    };

    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.documentElement.style.setProperty("--oh-keyboard-offset", "0px");
    };
  }, []);

  return offset;
}
