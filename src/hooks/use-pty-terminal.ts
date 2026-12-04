import React from "react";
import { useActiveConversation } from "#/hooks/query/use-active-conversation";
import { useBashCommandRunner } from "#/hooks/use-bash-command-runner";
import { useRuntimeIsReady } from "#/hooks/use-runtime-is-ready";

const POLL_INTERVAL_MS = 400;
const CONTROL_TIMEOUT_SECONDS = 15;
const PTY_ROOT = "/tmp/freehands-pty";

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function sessionDirectory(conversationId: string): string {
  return `${PTY_ROOT}/${conversationId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value: string): string {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
}

export interface PtyTerminalController {
  active: boolean;
  isStarting: boolean;
  error: string | null;
  start: () => void;
  stop: () => void;
  send: (input: string) => void;
  interrupt: () => void;
}

/**
 * Interactive terminal backed by a real PTY on the agent host.
 *
 * The agent-server exposes command execution, not a PTY socket, so the PTY is
 * created with `script` behind a FIFO. `script` allocates a TTY and forwards
 * bytes written to the FIFO to the shell's stdin; `tail -f` keeps the FIFO
 * open between commands. Output is polled as base64 so ANSI escapes and
 * partial UTF-8 sequences survive intact.
 */
export function usePtyTerminal({
  enabled,
  timeoutSeconds,
  onOutput,
}: {
  enabled: boolean;
  timeoutSeconds: number;
  onOutput: (output: string) => void;
}): PtyTerminalController {
  const { data: conversation } = useActiveConversation();
  const runtimeIsReady = useRuntimeIsReady();
  const conversationId = conversation?.id ?? null;
  const workingDir = conversation?.workspace?.working_dir?.trim() ?? "";
  const conversationUrl = conversation?.conversation_url;
  const sessionApiKey = conversation?.session_api_key;

  const runCommand = useBashCommandRunner(
    conversationUrl,
    sessionApiKey,
    runtimeIsReady && Boolean(workingDir),
    conversationId ?? undefined,
  );

  const [active, setActive] = React.useState(false);
  const [isStarting, setIsStarting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const offsetRef = React.useRef(0);
  const pollTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollingRef = React.useRef(false);
  const activeRef = React.useRef(false);
  const lastOutputRef = React.useRef(0);
  const outputHandlerRef = React.useRef(onOutput);
  outputHandlerRef.current = onOutput;

  const directory = conversationId ? sessionDirectory(conversationId) : "";

  const clearPoll = React.useCallback(() => {
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    pollTimerRef.current = null;
  }, []);

  const stop = React.useCallback(() => {
    activeRef.current = false;
    setActive(false);
    clearPoll();
    if (!directory || !workingDir) return;
    const command = [
      `dir=${shellQuote(directory)}`,
      `if [ -f "$dir/pid" ]; then`,
      `  pid=$(cat "$dir/pid" 2>/dev/null || true)`,
      `  if [ -n "$pid" ]; then kill -TERM -"$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true; fi`,
      `fi`,
      `rm -rf "$dir"`,
    ].join("\n");
    void runCommand(command, workingDir, CONTROL_TIMEOUT_SECONDS).catch(
      () => {},
    );
  }, [clearPoll, directory, runCommand, workingDir]);

  const poll = React.useCallback(async () => {
    if (!activeRef.current || pollingRef.current || !directory || !workingDir) {
      return;
    }
    pollingRef.current = true;
    try {
      const command = [
        `dir=${shellQuote(directory)}`,
        `if [ ! -f "$dir/out" ]; then printf 'SIZE 0\\n'; exit 0; fi`,
        `size=$(wc -c < "$dir/out")`,
        `if [ "$size" -gt ${offsetRef.current} ]; then`,
        `  tail -c +$(( ${offsetRef.current} + 1 )) "$dir/out" | base64 -w0`,
        `  printf '\\nSIZE %s\\n' "$size"`,
        `else`,
        `  printf 'SIZE %s\\n' "$size"`,
        `fi`,
      ].join("\n");
      const result = await runCommand(
        command,
        workingDir,
        CONTROL_TIMEOUT_SECONDS,
      );
      if (!activeRef.current) return;
      const match = /\n?SIZE (\d+)\s*$/.exec(result.stdout);
      if (match) {
        const size = Number(match[1]);
        const encoded = result.stdout.slice(0, match.index).replace(/\n$/, "");
        if (encoded) {
          const output = decodeBase64(encoded);
          if (output) {
            lastOutputRef.current = Date.now();
            outputHandlerRef.current(output);
          }
        }
        offsetRef.current = size;
      }
    } catch (pollError) {
      if (activeRef.current) {
        setError(
          pollError instanceof Error ? pollError.message : String(pollError),
        );
      }
    } finally {
      pollingRef.current = false;
      if (activeRef.current) {
        pollTimerRef.current = setTimeout(() => void poll(), POLL_INTERVAL_MS);
      }
    }
  }, [directory, runCommand, workingDir]);

  const start = React.useCallback(() => {
    if (
      !conversationId ||
      !workingDir ||
      !runtimeIsReady ||
      activeRef.current
    ) {
      return;
    }
    setError(null);
    setIsStarting(true);
    offsetRef.current = 0;
    const command = [
      `set -e`,
      `dir=${shellQuote(directory)}`,
      `mkdir -p "$dir"`,
      `rm -f "$dir/in" "$dir/out" "$dir/pid"`,
      `mkfifo "$dir/in"`,
      `if command -v setsid >/dev/null 2>&1; then`,
      `  setsid bash -c 'tail -f "$0/in" | script -q -f -c "bash -i" "$0/out"' "$dir" >/dev/null 2>&1 &`,
      `else`,
      `  bash -c 'tail -f "$0/in" | script -q -f -c "bash -i" "$0/out"' "$dir" >/dev/null 2>&1 &`,
      `fi`,
      `echo $! > "$dir/pid"`,
      `sleep 0.3`,
      `timeout 2 bash -c 'printf "" > "$0/in"' "$dir" 2>/dev/null || true`,
    ].join("\n");
    void runCommand(command, workingDir, CONTROL_TIMEOUT_SECONDS)
      .then(() => {
        activeRef.current = true;
        lastOutputRef.current = Date.now();
        setActive(true);
        void poll();
      })
      .catch((startError: unknown) => {
        setError(
          startError instanceof Error ? startError.message : String(startError),
        );
      })
      .finally(() => setIsStarting(false));
  }, [conversationId, directory, poll, runCommand, runtimeIsReady, workingDir]);

  const writeBytes = React.useCallback(
    (value: string) => {
      if (!activeRef.current || !directory || !workingDir) return;
      const command = `printf '%s' '${encodeBase64(value)}' | base64 -d >> ${shellQuote(`${directory}/in`)}`;
      void runCommand(command, workingDir, CONTROL_TIMEOUT_SECONDS).catch(
        (writeError: unknown) =>
          setError(
            writeError instanceof Error
              ? writeError.message
              : String(writeError),
          ),
      );
    },
    [directory, runCommand, workingDir],
  );

  const send = React.useCallback(
    (input: string) => {
      if (!activeRef.current) {
        start();
        return;
      }
      writeBytes(`${input}\n`);
    },
    [start, writeBytes],
  );

  const interrupt = React.useCallback(() => {
    writeBytes("\u0003");
  }, [writeBytes]);

  React.useEffect(() => {
    if (enabled && runtimeIsReady && workingDir && !activeRef.current) {
      start();
    }
    if (!enabled && activeRef.current) stop();
  }, [enabled, runtimeIsReady, start, stop, workingDir]);

  React.useEffect(
    () => () => {
      if (activeRef.current) {
        activeRef.current = false;
        clearPoll();
        if (directory && workingDir) {
          void runCommand(
            `dir=${shellQuote(directory)}; if [ -f "$dir/pid" ]; then pid=$(cat "$dir/pid"); kill -TERM -"$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true; fi; rm -rf "$dir"`,
            workingDir,
            CONTROL_TIMEOUT_SECONDS,
          ).catch(() => {});
        }
      }
    },
    [clearPoll, directory, runCommand, workingDir],
  );

  React.useEffect(() => {
    if (!active || timeoutSeconds <= 0) return undefined;
    const timer = setInterval(() => {
      if (
        activeRef.current &&
        Date.now() - lastOutputRef.current > timeoutSeconds * 1000
      ) {
        interrupt();
        lastOutputRef.current = Date.now();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [active, interrupt, timeoutSeconds]);

  return { active, isStarting, error, start, stop, send, interrupt };
}
