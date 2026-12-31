/**
 * Open a blank popup that the app still controls, with `window.opener` severed.
 *
 * OAuth and device-flow consent pages have to be driven by the opener: it
 * navigates the popup to the provider once the authorization URL is known and
 * polls `popup.closed` afterwards. That rules out `noopener`/`noreferrer`,
 * which make `window.open` return `null`. Opening `about:blank` first is the
 * way to get both: it is same-origin, so `opener` can be cut before the popup
 * reaches a third-party origin, which is what closes the reverse-tabnabbing
 * channel.
 */
export function openControllablePopup(): Window | null {
  const popup = window.open("about:blank", "_blank");
  if (popup) {
    popup.opener = null;
  }
  return popup;
}
