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
      // A fresh connect starts at -1 and asks for the whole log. If the log is
      // 0- or 1-indexed the first frame is that anchor, not a hole — without
      // this the cursor stays frozen at -1 until MAX_AHEAD frames have been
      // buffered, replaying the whole log on every reconnect. Only anchor for
      // seq 0/1: a larger first seq means lower seqs may still arrive.
      if (value < 0 && seq <= 1) {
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
