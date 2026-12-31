/**
 * Scoped logger for the servers and proxy code that ship inside the Docker
 * image and the packaged desktop app. It has no dependencies on purpose:
 * containers collect stdout, and the desktop bundle strips `node_modules`, so
 * a file sink would either duplicate log shipping or silently do nothing.
 * Dev scripts that also want the rotating file pass `write: fileLog`.
 */

/**
 * @param {string} scope Short component name, e.g. "static" or "proxy".
 * @param {{ console?: Pick<Console, "log" | "warn" | "error">,
 *   write?: (level: "info" | "warn" | "error", message: string) => void }} [sinks]
 */
export function createLogger(scope, sinks = {}) {
  const consoleSink = sinks.console ?? console;
  const write = sinks.write ?? (() => {});
  const withScope = (message) => `[${scope}] ${message}`;

  return {
    info(message) {
      consoleSink.log(withScope(message));
      write("info", withScope(message));
    },
    warn(message) {
      consoleSink.warn(withScope(message));
      write("warn", withScope(message));
    },
    error(message) {
      consoleSink.error(withScope(message));
      write("error", withScope(message));
    },
  };
}
