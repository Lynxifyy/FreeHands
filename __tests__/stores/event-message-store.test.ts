import { beforeEach, describe, expect, it } from "vitest";
import { useEventMessageStore } from "#/stores/event-message-store";

describe("useEventMessageStore", () => {
  beforeEach(() => {
    useEventMessageStore.setState({ submittedEventIds: [] });
  });

  it("does not add the same submitted event id twice", () => {
    // Act
    useEventMessageStore.getState().addSubmittedEventId("event-1");
    useEventMessageStore.getState().addSubmittedEventId("event-1");

    // Assert
    expect(useEventMessageStore.getState().submittedEventIds).toEqual([
      "event-1",
    ]);
  });

  it("keeps the list bounded during a long session", () => {
    // Act
    for (let i = 0; i < 150; i += 1) {
      useEventMessageStore.getState().addSubmittedEventId(`event-${i}`);
    }

    // Assert
    const ids = useEventMessageStore.getState().submittedEventIds;
    expect(ids).toHaveLength(100);
    expect(ids.at(-1)).toBe("event-149");
  });
});
