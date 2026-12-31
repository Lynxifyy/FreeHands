import { useTranslation } from "react-i18next";
import { TextShimmer } from "#/components/shared/text-shimmer";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { TerminalBoxesLoader } from "#/components/shared/terminal-boxes-loader";

type ConversationLoadingProps = {
  className?: string;
};

/**
 * Opening a conversation displays a monochrome terminal-style animation of the
 * three stacked 3D boxes splitting apart, orbiting in a ring with motion
 * trails, and bouncing back together above a monospace status prompt.
 */
export function ConversationLoading({ className }: ConversationLoadingProps) {
  const { t } = useTranslation("openhands");

  return (
    <div
      className={cn(
        "bg-surface flex h-full w-full flex-col items-center justify-center gap-3",
        className,
      )}
    >
      <TerminalBoxesLoader size={64} />
      <TextShimmer
        as="p"
        role="status"
        aria-live="polite"
        className="block w-full text-center font-mono text-xs font-medium tracking-wide leading-5"
        duration={0.9}
        spread={2}
      >
        {`> ${t(I18nKey.HOME$LOADING)}`}
      </TextShimmer>
    </div>
  );
}
