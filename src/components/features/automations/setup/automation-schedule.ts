/**
 * Schedule editing for an automation's trigger: the frequency choices the
 * setup panel offers, and the cron expression each one produces. Pure so the
 * mapping can be tested without mounting the panel.
 */

export const FREQUENCIES = [
  "once",
  "hourly",
  "daily",
  "weekdays",
  "weekly",
  "custom",
] as const;

export type Frequency = (typeof FREQUENCIES)[number];

export const DEFAULT_TIME = "09:00";
export const DEFAULT_CUSTOM_SCHEDULE = "0 9 * * *";
export const DEFAULT_EVENT_KEY = "issue_comment.created";

/** Next full hour, as the value of a `datetime-local` input. */
export function defaultScheduleDateTimeLocal(): string {
  const date = new Date();
  date.setSeconds(0, 0);
  date.setMinutes(0);
  date.setHours(date.getHours() + 1);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}T${hour}:${minute}`;
}

/** One-shot cron for a `datetime-local` value; daily at the default otherwise. */
export function onceCron(scheduleDateTime: string): string {
  const match = scheduleDateTime.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/,
  );
  if (!match) return DEFAULT_CUSTOM_SCHEDULE;
  const minute = Number(match[5]);
  const hour = Number(match[4]);
  const day = Number(match[3]);
  const month = Number(match[2]);
  return `${minute} ${hour} ${day} ${month} *`;
}

/** Comma-separated event keys as the trigger's `on` value. */
export function eventKeyPayload(value: string): string | string[] {
  const keys = value
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  if (keys.length <= 1) return keys[0] ?? DEFAULT_EVENT_KEY;
  return keys;
}

/** Cron weekdays are 0-6 (Sunday first); Monday is the safe fallback. */
function cronWeekday(weekday: string): number {
  const value = Number(weekday);
  if (!Number.isInteger(value) || value < 0 || value > 6) return 1;
  return value;
}

export function toCron(
  time: string,
  frequency: Frequency,
  customSchedule: string,
  scheduleDateTime: string,
  weekday: string,
): string {
  if (frequency === "custom") return customSchedule || DEFAULT_CUSTOM_SCHEDULE;
  if (frequency === "once") return onceCron(scheduleDateTime);
  if (frequency === "hourly") return "0 * * * *";

  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  const hour = match ? Number(match[1]) : NaN;
  const minute = match ? Number(match[2]) : NaN;
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return DEFAULT_CUSTOM_SCHEDULE;
  }
  const cronTime = `${minute} ${hour}`;
  if (frequency === "weekdays") return `${cronTime} * * 1-5`;
  if (frequency === "weekly") return `${cronTime} * * ${cronWeekday(weekday)}`;
  return `${cronTime} * * *`;
}
