/**
 * Resume cursor for `/sockets/session/{id}`.
 *
 * Durable frames are not delivered in `seq` order — a state update can overtake
 * the message persisted just before it — so resuming from the highest seq seen
 * would skip whatever was still in flight when the socket dropped. The cursor
 * is instead the highest seq with nothing missing below it.
 */
export interface SeqCursor {
  /** Highest seq with no gap below it, or `null` before the first connect. */
  readonly value: number | null;
  /** Begin a connection that replays everything after `base`. */
  start: (base: number) => void;
  observe: (seq: number) => void;
  clear: () => void;
}

/**
 * How far past a gap to wait before stepping over it. The server skips events
 * it cannot read, and that seq never arrives — on this connection or any
 * later one — so an unbounded wait would freeze the cursor at the hole and
 * replay from it on every reconnect.
 */
const MAX_AHEAD = 1024;

export function createSeqCursor(): SeqCursor {
  let value: number | null = null;
  let ahead = new Set<number>();

  const drain = () => {
    while (value !== null && ahead.has(value + 1)) {
      value += 1;
      ahead.delete(value);
    }
  };

  return {
    get value() {
      return value;
    },
    start: (base) => {
      value = base;
      // Anything seen past a gap is replayed on this connection and deduped.
      ahead = new Set();
    },
    observe: (seq) => {
      if (value === null || seq <= value) {
        return;
      }
      // A fresh connect starts at -1 and asks for the whole log. Anchor on
      // the first frame actually received, whatever its seq: when the history
      // preload failed the first live frame can be seq >= 2, and waiting for a
      // seq 0/1 that will never arrive froze the cursor at -1 until MAX_AHEAD
      // frames had been buffered — replaying the whole log on every reconnect.
      // Lower seqs that were in flight are still delivered on this connection;
      // the resume point just starts at the first frame we saw.
      if (value < 0) {
        value = seq - 1;
      }
      ahead.add(seq);
      drain();
      if (ahead.size > MAX_AHEAD) {
        // Step over the hole: the skipped event is unreadable on replay too.
        value = Math.min(...ahead) - 1;
        drain();
      }
    },
    clear: () => {
      value = null;
      ahead = new Set();
    },
  };
}
