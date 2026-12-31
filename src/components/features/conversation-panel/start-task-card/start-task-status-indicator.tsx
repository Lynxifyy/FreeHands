import { Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AppConversationStartTaskStatus } from "#/api/conversation-service/agent-server-conversation-service.types";
import { cn } from "#/utils/utils";
import { getTaskStatusI18nKey } from "#/utils/status";
import { TerminalBoxesLoader } from "#/components/shared/terminal-boxes-loader";

interface StartTaskStatusIndicatorProps {
  taskStatus: AppConversationStartTaskStatus;
}

/**
 * Active startup states show the monochrome terminal 3-box split/orbit/bounce
 * loader inside a dark terminal badge; READY/ERROR settle into static semantic
 * colors so the terminal state reads immediately.
 */
export function StartTaskStatusIndicator({
  taskStatus,
}: StartTaskStatusIndicatorProps) {
  const { t } = useTranslation("openhands");
  const label = t(getTaskStatusI18nKey(taskStatus));
  const isReady = taskStatus === "READY";
  const isError = taskStatus === "ERROR";
  const isActive = !isReady && !isError;

  return (
    <span
      data-testid="start-task-status-indicator"
      data-status={taskStatus}
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "relative inline-flex size-6 shrink-0 items-center justify-center rounded-full",
        "border shadow-[0_0_10px_rgba(255,255,255,0.08)]",
        "transition-[background-color,border-color,color,box-shadow] duration-700 ease-out",
        isReady &&
          "border-status-success/50 bg-status-success/15 text-status-success",
        isError &&
          "border-status-error/50 bg-status-error/15 text-status-error",
        isActive && "border-white/25 bg-[#0a0a0a] text-white",
      )}
    >
      {isActive ? (
        <TerminalBoxesLoader size={18} testId="start-task-terminal-loader" />
      ) : (
        <Play
          className="size-3 translate-x-px"
          fill="currentColor"
          strokeWidth={0}
          aria-hidden
        />
      )}
    </span>
  );
}
