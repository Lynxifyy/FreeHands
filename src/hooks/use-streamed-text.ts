import React from "react";
import { create } from "zustand";

/**
 * Reveal pace, in characters per millisecond (60 chars/s). Fast models deliver
 * several hundred characters a second; revealing at that pace reads as text
 * being dumped rather than written.
 */
const PACE = 0.06;

/**
 * How far the reveal may trail the model before it speeds up beyond `PACE`:
 * past this backlog, it drains at least `backlog / MAX_LAG_MS`, so a long
 * reply from a fast model never ends up more than ~10 seconds behind.
 */
const MAX_LAG_MS = 10000;

/**
 * Hooks still revealing text, so the chat can keep following a reply that is
 * still typing out after its stream has already finished.
 */
const useRevealingStore = create<{ ids: ReadonlySet<symbol> }>(() => ({
  ids: new Set(),
}));

const setRevealing = (id: symbol, isRevealing: boolean) =>
  useRevealingStore.setState((state) => {
    if (state.ids.has(id) === isRevealing) {
      return state;
    }
    const ids = new Set(state.ids);
    if (isRevealing) {
      ids.add(id);
    } else {
      ids.delete(id);
    }
    return { ids };
  });

/** Whether any streamed text is still being revealed on screen. */
export const useIsRevealingStreamedText = () =>
  useRevealingStore((state) => state.ids.size > 0);

export const isStreamedTextRevealing = () =>
  useRevealingStore.getState().ids.size > 0;

/**
 * Subscribe to reveal start/stop without re-rendering the subscriber. Used by
 * the scroll follower, which only needs to know whether to run its RAF loop.
 */
export const subscribeToStreamedTextRevealing = (
  listener: (isRevealing: boolean) => void,
): (() => void) =>
  useRevealingStore.subscribe((state, previous) => {
    const wasRevealing = previous.ids.size > 0;
    const isRevealing = state.ids.size > 0;
    if (wasRevealing !== isRevealing) listener(isRevealing);
  });

/**
 * Reveal `target` on a clock rather than at the granularity the network
 * happened to deliver it (#15493).
 *
 * Text is revealed at a steady `PACE`, so chunks that land in bursts read as
 * writing instead of a jump followed by a pause; only a backlog worth more
 * than `MAX_LAG_MS` speeds it up. Text that is not an extension of what is
 * already on screen (a superseding retry, or a different slot) snaps
 * immediately rather than being re-typed.
 */
export function useStreamedText(target: string): string {
  const [revealed, setRevealed] = React.useState(target);
  const revealedRef = React.useRef(target);
  // Fractional reveal position: the pace is under one character per frame.
  const positionRef = React.useRef(target.length);
  const frameRef = React.useRef<number | null>(null);
  const [revealId] = React.useState(() => Symbol("streamed-text"));

  React.useEffect(() => {
    const commit = (next: string) => {
      revealedRef.current = next;
      setRevealed(next);
    };

    if (
      !target.startsWith(revealedRef.current) ||
      typeof requestAnimationFrame !== "function"
    ) {
      positionRef.current = target.length;
      commit(target);
      return undefined;
    }
    if (revealedRef.current.length === target.length) {
      return undefined;
    }

    let lastTick = 0;
    const tick = (now: number) => {
      frameRef.current = null;
      // A backgrounded tab stops getting frames, so the first one after
      // returning can be seconds late. Clamping keeps that resume from
      // dumping the whole queued reply in a single frame.
      const elapsed = Math.min(lastTick ? now - lastTick : 16, 100);
      lastTick = now;

      const backlog = target.length - positionRef.current;
      const step = Math.max(PACE, backlog / MAX_LAG_MS) * elapsed;
      const position = Math.min(target.length, positionRef.current + step);
      let nextLength = Math.floor(position);
      positionRef.current = position;

      // Cut at a word boundary so a word does not visibly split across ticks.
      const finished = nextLength >= target.length;
      if (nextLength !== revealedRef.current.length) {
        if (!finished) {
          const boundary = target.indexOf(" ", nextLength);
          if (boundary !== -1 && boundary - nextLength <= 12) {
            nextLength = boundary + 1;
          }
        }
        // The snap can pass the fractional position; without moving it too,
        // the following frames advance from behind the text already on screen
        // and stall until the position catches up.
        if (nextLength > positionRef.current) {
          positionRef.current = nextLength;
        }
        commit(target.slice(0, nextLength));
      }

      if (!finished) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        setRevealing(revealId, false);
      }
    };

    setRevealing(revealId, true);
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      setRevealing(revealId, false);
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [target, revealId]);

  return revealed;
}
