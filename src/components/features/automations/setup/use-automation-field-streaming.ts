import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";

import type {
  AutomationSetupDraft,
  AutomationSetupField,
  AutomationSetupFormValues,
} from "#/api/automation-setup-types";

export const AGENT_FIELD_STREAM_CHARACTER_DELAY_MS = 12;
export const AGENT_FIELD_STREAM_SETTLE_DELAY_MS = 160;

type FieldMetadata = NonNullable<AutomationSetupDraft["fieldMetadata"]>;

export interface QueuedFieldStream {
  field: AutomationSetupField;
  value: AutomationSetupFormValues[AutomationSetupField];
  metadata?: FieldMetadata[AutomationSetupField];
}

// Long text is revealed character by character; values that are choices rather
// than prose (booleans, schedules, source names) would look like corruption.
const NON_CHARACTER_STREAM_FIELDS = new Set<AutomationSetupField>([
  "kind",
  "triggerKind",
  "frequency",
  "weekday",
  "model",
  "agentProfileId",
  "showTimeout",
  "time",
  "pluginList",
]);

function shouldCharacterStreamField(
  field: AutomationSetupField,
  value: AutomationSetupFormValues[AutomationSetupField],
): value is string {
  return typeof value === "string" && !NON_CHARACTER_STREAM_FIELDS.has(field);
}

interface UseAutomationFieldStreamingOptions {
  setForm: Dispatch<SetStateAction<AutomationSetupFormValues>>;
  setStreamingField: Dispatch<SetStateAction<AutomationSetupField | null>>;
  setFieldMetadata: Dispatch<SetStateAction<FieldMetadata>>;
}

/**
 * Reveals agent-written form fields one at a time, character by character, so a
 * patch from the server reads as typing rather than as a jump. One field streams
 * at a time; the rest wait in the queue. `generation` invalidates every pending
 * timeout when a new patch supersedes the one being revealed.
 */
export function useAutomationFieldStreaming({
  setForm,
  setStreamingField,
  setFieldMetadata,
}: UseAutomationFieldStreamingOptions) {
  const queueRef = useRef<QueuedFieldStream[]>([]);
  const isProcessingRef = useRef(false);
  const generationRef = useRef(0);
  const timeoutsRef = useRef<number[]>([]);
  const processQueuedRef = useRef<() => void>(() => {});

  const clearQueuedStreams = useCallback(() => {
    generationRef.current += 1;
    for (const timeoutId of timeoutsRef.current) {
      window.clearTimeout(timeoutId);
    }
    timeoutsRef.current = [];
    queueRef.current = [];
    isProcessingRef.current = false;
    setStreamingField(null);
  }, [setStreamingField]);

  const scheduleStreamStep = useCallback(
    (callback: () => void, delay: number, generation: number) => {
      const timeoutId = window.setTimeout(() => {
        timeoutsRef.current = timeoutsRef.current.filter(
          (queuedTimeoutId) => queuedTimeoutId !== timeoutId,
        );
        if (generation !== generationRef.current) return;
        callback();
      }, delay);
      timeoutsRef.current.push(timeoutId);
    },
    [],
  );

  const finishCurrentStream = useCallback(
    (
      field: AutomationSetupField,
      metadata: FieldMetadata[AutomationSetupField] | undefined,
      generation: number,
    ) => {
      if (metadata) {
        setFieldMetadata((previous) => ({ ...previous, [field]: metadata }));
      }
      isProcessingRef.current = false;
      scheduleStreamStep(
        () => processQueuedRef.current(),
        AGENT_FIELD_STREAM_SETTLE_DELAY_MS,
        generation,
      );
    },
    [scheduleStreamStep, setFieldMetadata],
  );

  const processQueuedStreams = useCallback(() => {
    if (isProcessingRef.current) return;
    const nextStream = queueRef.current.shift();
    if (!nextStream) {
      setStreamingField(null);
      return;
    }

    const generation = generationRef.current;
    isProcessingRef.current = true;
    setStreamingField(nextStream.field);

    if (!shouldCharacterStreamField(nextStream.field, nextStream.value)) {
      setForm((previous) => ({
        ...previous,
        [nextStream.field]: nextStream.value,
      }));
      finishCurrentStream(nextStream.field, nextStream.metadata, generation);
      return;
    }

    const streamValue = nextStream.value;
    setForm((previous) => ({ ...previous, [nextStream.field]: "" }));
    let nextCharacterIndex = 0;
    const streamNextCharacter = () => {
      nextCharacterIndex += 1;
      setForm((previous) => ({
        ...previous,
        [nextStream.field]: streamValue.slice(0, nextCharacterIndex),
      }));
      if (nextCharacterIndex < streamValue.length) {
        scheduleStreamStep(
          streamNextCharacter,
          AGENT_FIELD_STREAM_CHARACTER_DELAY_MS,
          generation,
        );
        return;
      }
      finishCurrentStream(nextStream.field, nextStream.metadata, generation);
    };

    scheduleStreamStep(
      streamNextCharacter,
      AGENT_FIELD_STREAM_CHARACTER_DELAY_MS,
      generation,
    );
  }, [finishCurrentStream, scheduleStreamStep, setForm, setStreamingField]);

  processQueuedRef.current = processQueuedStreams;

  useEffect(() => () => clearQueuedStreams(), [clearQueuedStreams]);

  const enqueueStreams = useCallback((streams: QueuedFieldStream[]) => {
    queueRef.current.push(...streams);
    processQueuedRef.current();
  }, []);

  const getQueuedFields = useCallback(
    () => queueRef.current.map((queuedStream) => queuedStream.field),
    [],
  );

  return { clearQueuedStreams, enqueueStreams, getQueuedFields };
}
