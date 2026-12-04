import { BrowserSnapshot } from "./browser-snapshot";
import { BrowserChromeBar } from "./browser-chrome-bar";
import { EmptyBrowserMessage } from "./empty-browser-message";
import { useBrowserStore } from "#/stores/browser-store";

export function BrowserPanel() {
  const {
    url,
    screenshotSrc,
    entryIndex,
    entries,
    reloadNonce,
    setUrl,
    goBack,
    goForward,
    reload,
  } = useBrowserStore();
  const hasPage = Boolean(screenshotSrc);

  // Observations may carry a raw base64 PNG, a full data URL, or an HTTP(S)
  // screenshot URL. Only prefix bare base64 payloads.
  const imgSrc = /^(?:data:image\/|https?:\/\/)/i.test(screenshotSrc ?? "")
    ? screenshotSrc
    : `data:image/png;base64,${screenshotSrc ?? ""}`;

  return (
    <div className="flex h-full min-h-0 w-full flex-col text-muted">
      <BrowserChromeBar
        url={url}
        hasPage={hasPage}
        canGoBack={entryIndex > 0}
        canGoForward={entryIndex >= 0 && entryIndex < entries.length - 1}
        onBack={goBack}
        onForward={goForward}
        onReload={reload}
        onNavigate={setUrl}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-hide bg-surface">
        {screenshotSrc ? (
          <BrowserSnapshot key={reloadNonce} src={imgSrc} />
        ) : (
          <EmptyBrowserMessage />
        )}
      </div>
    </div>
  );
}
