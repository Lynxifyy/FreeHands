import React from "react";
import { useTranslation } from "react-i18next";
import { Terminal } from "lucide-react";
import type { OliTimelineItem, OliDiffStatus } from "#/hooks/use-oli-session";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { OliDiffCard } from "./oli-diff-card";
import { OliTraceBlock } from "./oli-trace-block";

interface OliTranscriptProps {
  items: OliTimelineItem[];
  onApply: (patchId: string) => void;
  onDiscard: (patchId: string) => void;
}

function MessageRow({
  role,
  text,
}: {
  role: "user" | "assistant" | "system";
  text: string;
}) {
  if (role === "user") {
    return (
      <div
        data-testid="oli-user-message"
        className="flex gap-2 font-mono text-[12.5px] text-content"
      >
        <span aria-hidden="true" className="select-none text-logo">
          &gt;
        </span>
        <p className="min-w-0 whitespace-pre-wrap break-words">{text}</p>
      </div>
    );
  }

  if (role === "system") {
    return (
      <p
        data-testid="oli-system-message"
        className="border-l-2 border-border-subtle pl-2 font-mono text-[11.5px] text-text-tertiary"
      >
        {text}
      </p>
    );
  }

  return (
    <div
      data-testid="oli-assistant-message"
      className="rounded-lg border border-border-subtle/70 border-l-2 border-l-logo bg-surface/50 px-3 py-2"
    >
      <p className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed text-text-secondary">
        {text}
      </p>
    </div>
  );
}

function DiffRow({
  item,
  onApply,
  onDiscard,
}: {
  item: Extract<OliTimelineItem, { kind: "diff" }>;
  onApply: (patchId: string) => void;
  onDiscard: (patchId: string) => void;
}) {
  const status: OliDiffStatus = item.status;
  return (
    <OliDiffCard
      diff={item.diff}
      status={status}
      onApply={onApply}
      onDiscard={onDiscard}
    />
  );
}

export function OliTranscript({
  items,
  onApply,
  onDiscard,
}: OliTranscriptProps) {
  const { t } = useTranslation("openhands");
  const bottomRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    // jsdom has no layout, so the scroll target is optional at runtime.
    bottomRef.current?.scrollIntoView?.({ block: "end" });
  }, [items.length]);

  if (items.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Terminal width={28} height={28} className="text-text-tertiary" />
        <div>
          <p className="text-sm font-medium text-content">
            {t(I18nKey.OLI$EMPTY_TITLE)}
          </p>
          <p className="mt-1 max-w-sm text-xs text-text-tertiary">
            {t(I18nKey.OLI$EMPTY_BODY)}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="oli-transcript"
      className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-4"
    >
      {items.map((item) => {
        if (item.kind === "message") {
          return <MessageRow key={item.id} role={item.role} text={item.text} />;
        }
        if (item.kind === "trace") {
          return <OliTraceBlock key={item.id} trace={item.trace} />;
        }
        return (
          <DiffRow
            key={item.id}
            item={item}
            onApply={onApply}
            onDiscard={onDiscard}
          />
        );
      })}
      <div ref={bottomRef} className={cn("h-px w-full")} />
    </div>
  );
}
