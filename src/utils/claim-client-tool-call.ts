/**
 * Remember which client tool calls have already been acted on.
 *
 * Unlike the Canvas UI tool, some client tools are not idempotent: replaying
 * their ActionEvent (a socket reconnect that falls back to `resend_mode:
 * "all"`, or a REST/WebSocket race after a reload) would repeat real work.
 * Claim the tool call before doing any so a replay that arrives mid-flight is
 * dropped too. Returns false when the call was already claimed.
 */
const MAX_ENTRIES = 100;
const memoryLedgers = new Map<string, string[]>();
let storageAvailable = true;

function readLedger(ledgerKey: string): string[] {
  if (storageAvailable) {
    try {
      const raw = window.localStorage.getItem(ledgerKey);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string => typeof id === "string");
      }
      return [];
    } catch {
      // A corrupt or unavailable store must not block the call; fall back to
      // the in-memory ledger for the rest of this tab session.
      storageAvailable = false;
    }
  }
  return memoryLedgers.get(ledgerKey) ?? [];
}

function writeLedger(ledgerKey: string, ids: string[]): void {
  const capped = ids.slice(-MAX_ENTRIES);
  if (storageAvailable) {
    try {
      window.localStorage.setItem(ledgerKey, JSON.stringify(capped));
      return;
    } catch {
      storageAvailable = false;
    }
  }
  // Quota exceeded or storage unavailable: the in-memory ledger still
  // prevents duplicate work for this tab.
  memoryLedgers.set(ledgerKey, capped);
}

export function claimClientToolCall(ledgerKey: string, toolCallId: string) {
  const handled = readLedger(ledgerKey);
  if (handled.includes(toolCallId)) return false;
  writeLedger(ledgerKey, [...handled, toolCallId]);
  return true;
}
