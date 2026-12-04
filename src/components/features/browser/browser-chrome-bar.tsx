import React from "react";
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";

type BrowserChromeBarProps = {
  url: string;
  hasPage: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onBack?: () => void;
  onForward?: () => void;
  onReload?: () => void;
  onNavigate?: (url: string) => void;
};

function normalizeUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function BrowserChromeBar({
  url,
  hasPage,
  canGoBack = false,
  canGoForward = false,
  onBack,
  onForward,
  onReload,
  onNavigate,
}: BrowserChromeBarProps) {
  const { t } = useTranslation("openhands");
  const externalUrl = /^https?:\/\//i.test(url) ? url : undefined;
  const [draft, setDraft] = React.useState(url);

  React.useEffect(() => setDraft(url), [url]);

  const disabledButtonClassName = cn(
    "shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-md",
    "text-text-tertiary opacity-40 cursor-not-allowed",
  );
  const buttonClassName = cn(
    "shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-md",
    "text-text-tertiary hover:bg-tertiary cursor-pointer",
  );
  const iconClassName = "w-3.5 h-3.5";

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next = normalizeUrl(draft);
    if (!next) return;
    setDraft(next);
    onNavigate?.(next);
  };

  return (
    <div
      className="flex w-full min-h-8.5 shrink-0 items-center gap-1 border-b border-border px-2 py-1.5"
      data-testid="browser-chrome-bar"
    >
      <button
        type="button"
        onClick={onBack}
        disabled={!canGoBack}
        aria-label={t(I18nKey.BUTTON$BACK)}
        title={t(I18nKey.BUTTON$BACK)}
        data-testid="browser-chrome-back"
        className={canGoBack ? buttonClassName : disabledButtonClassName}
      >
        <ArrowLeft className={iconClassName} aria-hidden strokeWidth={2} />
      </button>
      <button
        type="button"
        onClick={onForward}
        disabled={!canGoForward}
        aria-label={t(I18nKey.BUTTON$FORWARD)}
        title={t(I18nKey.BUTTON$FORWARD)}
        data-testid="browser-chrome-forward"
        className={canGoForward ? buttonClassName : disabledButtonClassName}
      >
        <ArrowRight className={iconClassName} aria-hidden strokeWidth={2} />
      </button>
      <button
        type="button"
        onClick={onReload}
        disabled={!hasPage}
        aria-label={t(I18nKey.BUTTON$RELOAD)}
        title={t(I18nKey.BUTTON$RELOAD)}
        data-testid="browser-chrome-reload"
        className={hasPage ? buttonClassName : disabledButtonClassName}
      >
        <RotateCw className={iconClassName} aria-hidden strokeWidth={2} />
      </button>

      <form onSubmit={submit} className="min-w-0 flex-1">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={t(I18nKey.BROWSER$URL_PLACEHOLDER)}
          placeholder={t(I18nKey.BROWSER$URL_PLACEHOLDER)}
          data-testid="browser-chrome-url-input"
          title={url || undefined}
          className={cn(
            "w-full min-h-7 min-w-0 rounded-md border border-border px-2 text-xs leading-5",
            "bg-surface-raised text-text-tertiary outline-none focus:border-border-strong",
          )}
        />
      </form>

      {hasPage && externalUrl ? (
        <a
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t(I18nKey.BUTTON$OPEN_IN_NEW_TAB)}
          title={t(I18nKey.BUTTON$OPEN_IN_NEW_TAB)}
          data-testid="browser-chrome-open-external"
          className={buttonClassName}
        >
          <ExternalLink className={iconClassName} aria-hidden strokeWidth={2} />
        </a>
      ) : (
        <button
          type="button"
          disabled
          aria-label={t(I18nKey.BUTTON$OPEN_IN_NEW_TAB)}
          title={t(I18nKey.BUTTON$OPEN_IN_NEW_TAB)}
          className={disabledButtonClassName}
        >
          <ExternalLink className={iconClassName} aria-hidden strokeWidth={2} />
        </button>
      )}
    </div>
  );
}
