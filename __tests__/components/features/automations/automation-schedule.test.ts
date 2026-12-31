import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CUSTOM_SCHEDULE,
  DEFAULT_EVENT_KEY,
  defaultScheduleDateTimeLocal,
  eventKeyPayload,
  onceCron,
  toCron,
} from "#/components/features/automations/setup/automation-schedule";

describe("toCron", () => {
  it("maps the repeating frequencies onto the chosen time", () => {
    expect(toCron("09:05", "daily", "", "", "1")).toBe("5 9 * * *");
    expect(toCron("08:30", "weekdays", "", "", "1")).toBe("30 8 * * 1-5");
    expect(toCron("18:00", "weekly", "", "", "3")).toBe("0 18 * * 3");
  });

  it("keeps hourly independent of the time field", () => {
    expect(toCron("not-a-time", "hourly", "", "", "1")).toBe("0 * * * *");
  });

  it("falls back to Monday for an invalid weekly weekday", () => {
    expect(toCron("09:00", "weekly", "", "", "9")).toBe("0 9 * * 1");
    expect(toCron("09:00", "weekly", "", "", "monday")).toBe("0 9 * * 1");
  });

  it("passes a custom schedule through, defaulting when it is empty", () => {
    expect(toCron("09:00", "custom", "*/15 * * * *", "", "1")).toBe(
      "*/15 * * * *",
    );
    expect(toCron("09:00", "custom", "", "", "1")).toBe(
      DEFAULT_CUSTOM_SCHEDULE,
    );
  });

  it("falls back to the default schedule for an unparseable time", () => {
    expect(toCron("25:00", "daily", "", "", "1")).toBe(DEFAULT_CUSTOM_SCHEDULE);
    expect(toCron("", "daily", "", "", "1")).toBe(DEFAULT_CUSTOM_SCHEDULE);
  });
});

describe("onceCron", () => {
  it("schedules a single run at the chosen date and time", () => {
    expect(onceCron("2026-03-02T14:15")).toBe("15 14 2 3 *");
  });

  it("falls back to the default schedule for a malformed value", () => {
    expect(onceCron("2026-03-02")).toBe(DEFAULT_CUSTOM_SCHEDULE);
  });
});

describe("eventKeyPayload", () => {
  it("returns a single key as a string and several as an array", () => {
    expect(eventKeyPayload("push")).toBe("push");
    expect(eventKeyPayload(" pull_request.opened , issues.opened ")).toEqual([
      "pull_request.opened",
      "issues.opened",
    ]);
  });

  it("defaults when no key is entered", () => {
    expect(eventKeyPayload("")).toBe(DEFAULT_EVENT_KEY);
    expect(eventKeyPayload(" , ")).toBe(DEFAULT_EVENT_KEY);
  });
});

describe("defaultScheduleDateTimeLocal", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults to the next full hour", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 31, 10, 12, 45));

    expect(defaultScheduleDateTimeLocal()).toBe("2026-03-31T11:00");
  });

  it("rolls over into the next day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 31, 23, 30));

    expect(defaultScheduleDateTimeLocal()).toBe("2026-04-01T00:00");
  });
});
