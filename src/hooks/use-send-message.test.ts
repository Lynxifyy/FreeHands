import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSendMessage } from "./use-send-message";
import { createChatMessage } from "#/services/chat-service";

const sendMessage = vi.fn();

vi.mock("#/contexts/conversation-websocket-context", () => ({
  useConversationWebSocket: () => ({ sendMessage }),
}));

vi.mock("#/hooks/use-conversation-id", () => ({
  useOptionalConversationId: () => ({ conversationId: "conv-1" }),
}));

const IMAGE = "data:image/png;base64,AAAA";

const send = async (message: ReturnType<typeof createChatMessage>) => {
  const { result } = renderHook(() => useSendMessage());
  return result.current.send(message as unknown as Record<string, unknown>);
};

describe("useSendMessage", () => {
  beforeEach(() => {
    sendMessage.mockReset();
    sendMessage.mockResolvedValue({ queued: false });
  });

  it("sends text with its images", async () => {
    await send(createChatMessage("hello", [IMAGE], [], "2026-01-01T00:00:00Z"));

    expect(sendMessage).toHaveBeenCalledWith({
      role: "user",
      content: [
        { type: "text", text: "hello" },
        { type: "image", image_urls: [IMAGE] },
      ],
    });
  });

  it("sends an image-only message instead of dropping it", async () => {
    await send(createChatMessage("", [IMAGE], [], "2026-01-01T00:00:00Z"));

    expect(sendMessage).toHaveBeenCalledWith({
      role: "user",
      content: [
        { type: "text", text: "" },
        { type: "image", image_urls: [IMAGE] },
      ],
    });
  });

  it("does not send a message with no text and no images", async () => {
    const result = await send(
      createChatMessage("", [], [], "2026-01-01T00:00:00Z"),
    );

    expect(sendMessage).not.toHaveBeenCalled();
    expect(result).toEqual({ queued: false });
  });
});
