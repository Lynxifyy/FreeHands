/**
 * Retry helper for API calls with exponential backoff and jitter.
 */

/** Read an HTTP status from the common error shapes clients throw. */
function httpStatusOf(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as {
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
  };
  for (const value of [
    candidate.status,
    candidate.statusCode,
    candidate.response?.status,
  ]) {
    if (typeof value === "number") return value;
  }
  return undefined;
}

/** A 4xx will not succeed on retry, except a timeout or a rate limit. */
function isRetryable(error: unknown): boolean {
  const status = httpStatusOf(error);
  if (status === undefined || status < 400 || status >= 500) return true;
  return status === 408 || status === 429;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelayMs: number = 500,
  signal?: AbortSignal,
): Promise<T> {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (signal?.aborted || !isRetryable(error) || attempt >= maxRetries - 1) {
        throw error;
      }

      // Jitter spreads parallel callers instead of retrying in lockstep.
      const delay = baseDelayMs * 2 ** attempt * (0.5 + Math.random() * 0.5);

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, delay);
        const onAbort = () => {
          clearTimeout(timer);
          reject(
            signal?.reason ??
              new DOMException("The operation was aborted", "AbortError"),
          );
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  }

  throw new Error("Retry attempts exhausted");
}
