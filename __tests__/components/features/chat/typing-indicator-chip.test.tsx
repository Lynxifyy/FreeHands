import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TypingIndicator } from "#/components/features/chat/typing-indicator";
import { I18nKey } from "#/i18n/declaration";
import { RECOMMENDED_DEEPSEEK_MODEL } from "#/utils/format-model-name";
import {
  SecurityRisk,
  type ActionEvent,
  type ObservationEvent,
} from "#/types/agent-server/core";
import type { Action } from "#/types/agent-server/core/base/action";

// `t` echoes the key (the repo-wide convention) but records its arguments, so
// a test can assert the interpolation values the chip passes through.
const { t } = vi.hoisted(() => ({ t: vi.fn((key: string) => key) }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t }),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}));

const makeActionEvent = (id: string, action: Action): ActionEvent => ({
  id,
  timestamp: `2026-07-27T18:00:${id.padStart(2, "0")}Z`,
  source: "agent",
  thought: [],
  thinking_blocks: [],
  action,
  tool_name: action.kind,
  tool_call_id: `tool-${id}`,
  tool_call: {
    id: `tool-${id}`,
    type: "function",
    function: { name: action.kind, arguments: "{}" },
  },
  llm_response_id: `response-${id}`,
  security_risk: SecurityRisk.LOW,
});

const taskAction = (id: string, subagent: string): ActionEvent =>
  makeActionEvent(id, {
    kind: "TaskAction",
    prompt: "Write the feature",
    subagent_type: subagent,
    description: "Delegate to a coder",
  });

const taskObservation = (
  id: string,
  action: ActionEvent,
): ObservationEvent => ({
  id,
  timestamp: `2026-07-27T18:01:${id.padStart(2, "0")}Z`,
  source: "environment",
  tool_name: action.tool_name,
  tool_call_id: action.tool_call_id,
  action_id: action.id,
  observation: {
    kind: "TaskObservation",
    content: [],
    task_id: "task-1",
    subagent: "oli",
    status: "completed",
  },
});

const makeTerminalObservation = (
  id: string,
  action: ActionEvent,
): ObservationEvent => ({
  id,
  timestamp: `2026-07-27T18:01:${id.padStart(2, "0")}Z`,
  source: "environment",
  tool_name: action.tool_name,
  tool_call_id: action.tool_call_id,
  action_id: action.id,
  observation: {
    kind: "TerminalObservation",
    content: [],
    command: "npm run build",
    exit_code: 0,
    is_error: false,
    timeout: false,
    metadata: {
      exit_code: 0,
      pid: 1,
      username: "openhands",
      hostname: "runtime",
      prefix: "",
      suffix: "",
      working_dir: "/workspace/project",
      py_interpreter_path: null,
    },
  },
});

beforeEach(() => {
  t.mockClear();
});

describe("TypingIndicator status", () => {
  it("shows the agent thinking label for any model", () => {
    const { unmount } = render(
      <TypingIndicator events={[]} model={RECOMMENDED_DEEPSEEK_MODEL} />,
    );

    expect(screen.getByTestId("live-activity-chip")).toHaveTextContent(
      I18nKey.THINKING$AGENT_WORKING,
    );
    expect(t).toHaveBeenCalledWith(I18nKey.THINKING$AGENT_WORKING);
    expect(screen.queryByTestId("oli-robot-head")).not.toBeInTheDocument();
    unmount();

    // The chip no longer names the model, so a different one reads the same.
    render(<TypingIndicator events={[]} model="openai/gpt-5.6-sol" />);
    expect(screen.getByTestId("live-activity-chip")).toHaveTextContent(
      I18nKey.THINKING$AGENT_WORKING,
    );
    expect(t).not.toHaveBeenCalledWith(
      I18nKey.ACTION_MESSAGE$MODEL_THINKING,
      expect.anything(),
    );
  });

  it("keeps the label and the loader while Oli helps", () => {
    render(<TypingIndicator events={[taskAction("1", "oli")]} />);

    expect(screen.getByTestId("live-activity-chip")).toHaveAttribute(
      "data-oli-active",
      "thinking",
    );
    expect(screen.getByTestId("live-activity-chip")).toHaveTextContent(
      I18nKey.THINKING$AGENT_WORKING,
    );
    // The chip is a terminal loader now, not the Oli robot head.
    expect(screen.getByTestId("terminal-boxes-loader")).toBeInTheDocument();
    expect(screen.queryByTestId("oli-robot-head")).not.toBeInTheDocument();
  });

  it("keeps the label once the delegation resolves", () => {
    const delegation = taskAction("1", "oli");

    render(
      <TypingIndicator
        events={[delegation, taskObservation("2", delegation)]}
      />,
    );

    expect(screen.getByTestId("live-activity-chip")).toHaveAttribute(
      "data-oli-active",
      "false",
    );
    expect(screen.getByTestId("live-activity-chip")).toHaveTextContent(
      I18nKey.THINKING$AGENT_WORKING,
    );
  });

  it("shows the running command as a second, dimmed line", () => {
    render(
      <TypingIndicator
        events={[
          makeActionEvent("1", {
            kind: "TerminalAction",
            command: "npm run build",
            is_input: false,
            timeout: null,
            reset: false,
          }),
        ]}
        model={RECOMMENDED_DEEPSEEK_MODEL}
      />,
    );

    const command = screen.getByTestId("live-activity-command");
    expect(command).toHaveTextContent("npm run build");
    expect(command).toHaveClass("text-text-secondary/50");
  });

  it("drops the command line once the command finishes", () => {
    const running = makeActionEvent("1", {
      kind: "TerminalAction",
      command: "npm run build",
      is_input: false,
      timeout: null,
      reset: false,
    });

    render(
      <TypingIndicator
        events={[running, makeTerminalObservation("2", running)]}
        model={RECOMMENDED_DEEPSEEK_MODEL}
      />,
    );

    expect(
      screen.queryByTestId("live-activity-command"),
    ).not.toBeInTheDocument();
  });
});
