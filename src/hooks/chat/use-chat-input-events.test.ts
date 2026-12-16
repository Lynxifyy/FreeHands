import { renderHook } from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatInputEvents } from "./use-chat-input-events";

const isMobileUserAgent = vi.fn(() => false);
vi.mock("#/utils/utils", () => ({
  isMobileUserAgent: () => isMobileUserAgent(),
}));

interface KeyDownOptions {
  shiftKey?: boolean;
  isComposing?: boolean;
}

const pressEnter = (
  handleKeyDown: (
    event: React.KeyboardEvent,
    disabled: boolean,
    handleSubmit: () => void,
  ) => void,
  { shiftKey = false, isComposing = false }: KeyDownOptions = {},
) => {
  const preventDefault = vi.fn();
  const handleSubmit = vi.fn();
  handleKeyDown(
    {
      key: "Enter",
      shiftKey,
      preventDefault,
      nativeEvent: { isComposing },
    } as unknown as React.KeyboardEvent,
    false,
    handleSubmit,
  );
  return { preventDefault, handleSubmit };
};

const renderEvents = ({
  contentEmpty,
  hasAttachments,
}: {
  contentEmpty: boolean;
  hasAttachments: boolean;
}) => {
  const increaseHeightForEmptyContent = vi.fn();
  const { result } = renderHook(() =>
    useChatInputEvents(
      { current: null },
      vi.fn(),
      increaseHeightForEmptyContent,
      () => contentEmpty,
      undefined,
      undefined,
      hasAttachments,
    ),
  );
  return {
    handleKeyDown: result.current.handleKeyDown,
    increaseHeightForEmptyContent,
  };
};

describe("useChatInputEvents", () => {
  beforeEach(() => {
    isMobileUserAgent.mockReturnValue(false);
  });

  describe("Enter submits", () => {
    it("submits text content", () => {
      const { handleKeyDown } = renderEvents({
        contentEmpty: false,
        hasAttachments: false,
      });

      const { preventDefault, handleSubmit } = pressEnter(handleKeyDown);

      expect(handleSubmit).toHaveBeenCalledTimes(1);
      expect(preventDefault).toHaveBeenCalled();
    });

    it("submits when only attachments are present", () => {
      const { handleKeyDown } = renderEvents({
        contentEmpty: true,
        hasAttachments: true,
      });

      const { handleSubmit } = pressEnter(handleKeyDown);

      expect(handleSubmit).toHaveBeenCalledTimes(1);
    });
  });

  describe("Enter does not submit", () => {
    it("ignores an empty composer with no attachments", () => {
      const { handleKeyDown, increaseHeightForEmptyContent } = renderEvents({
        contentEmpty: true,
        hasAttachments: false,
      });

      const { preventDefault, handleSubmit } = pressEnter(handleKeyDown);

      expect(handleSubmit).not.toHaveBeenCalled();
      expect(preventDefault).toHaveBeenCalled();
      expect(increaseHeightForEmptyContent).toHaveBeenCalled();
    });

    it("keeps Shift+Enter as a newline", () => {
      const { handleKeyDown } = renderEvents({
        contentEmpty: false,
        hasAttachments: false,
      });

      const { handleSubmit } = pressEnter(handleKeyDown, { shiftKey: true });

      expect(handleSubmit).not.toHaveBeenCalled();
    });

    it("leaves Enter to the send button on mobile", () => {
      isMobileUserAgent.mockReturnValue(true);
      const { handleKeyDown } = renderEvents({
        contentEmpty: false,
        hasAttachments: false,
      });

      const { handleSubmit } = pressEnter(handleKeyDown);

      expect(handleSubmit).not.toHaveBeenCalled();
    });

    it("ignores Enter while an IME composition is active", () => {
      const { handleKeyDown } = renderEvents({
        contentEmpty: false,
        hasAttachments: false,
      });

      const { handleSubmit } = pressEnter(handleKeyDown, {
        isComposing: true,
      });

      expect(handleSubmit).not.toHaveBeenCalled();
    });
  });
});
