// Retry policy shared by every paid API call (TTS providers, sound generation).
import { setTimeout as sleepMs } from "node:timers/promises";

/** Longest single wait: a server Retry-After past this is cut to it, and so is the exponential backoff. */
export const MAX_WAIT_MS = 60_000;

/** Thrown by providers for transient failures (429/5xx/network). Only this is retried. */
export class RetryableError extends Error {
  /** HTTP status when the server answered (429 gets the larger budget); undefined for a network failure */
  readonly status?: number;
  /** the server's Retry-After, in ms */
  readonly retryAfterMs?: number;
  constructor(message: string, opts: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

/** Retry-After header -> ms: delta-seconds or an HTTP-date (0 if already past); undefined if absent or unreadable. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = /[a-z]/i.test(v) ? Date.parse(v) : NaN;
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

export interface RetryOpts {
  /** retries after the first attempt for 5xx and network failures (default 4) */
  retries?: number;
  /** retries for HTTP 429, counted apart from the others (default 7) */
  rateLimitRetries?: number;
  /** backoff base in ms (default 1000): without a Retry-After, retry k (from 0) waits random() × min(60 s, base × 2^k) */
  backoffMs?: number;
  /** injectable for tests */
  sleep?: (ms: number) => Promise<unknown>;
  random?: () => number;
}

/**
 * Runs fn, retrying RetryableError: a 429 up to rateLimitRetries times, anything else up to retries times. A server
 * Retry-After is waited as sent (capped at 60 s); otherwise full-jitter exponential backoff, so concurrent callers
 * that were throttled together do not come back together.
 */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOpts = {}): Promise<T> {
  const retries = opts.retries ?? 4, rateLimitRetries = opts.rateLimitRetries ?? 7, backoffMs = opts.backoffMs ?? 1000;
  const sleep = opts.sleep ?? sleepMs, random = opts.random ?? Math.random;
  let limited = 0, other = 0;
  for (let k = 0; ; k++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof RetryableError)) throw e;
      if (e.status === 429 ? limited++ >= rateLimitRetries : other++ >= retries) throw e;
      const wait = e.retryAfterMs !== undefined
        ? Math.min(e.retryAfterMs, MAX_WAIT_MS)
        : random() * Math.min(MAX_WAIT_MS, backoffMs * 2 ** k);
      if (wait > 0) await sleep(wait);
    }
  }
}
