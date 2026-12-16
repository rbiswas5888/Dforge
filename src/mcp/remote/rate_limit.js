// @ts-check
/**
 * Token-bucket rate limiting: each key may make `perMinute` requests a
 * minute on average, with bursts up to `perMinute`.
 */
export class RateLimiter {
  /** @param {{ perMinute: number, now?: () => number }} options */
  constructor({ perMinute, now = Date.now }) {
    this.capacity = Math.max(1, perMinute);
    this.refillPerMs = this.capacity / 60_000;
    this.now = now;
    /** @type {Map<string, { tokens: number, at: number }>} */
    this.buckets = new Map();
  }

  /** @returns {{ ok: boolean, retryAfterSeconds: number }} */
  take(key) {
    const now = this.now();
    const b = this.buckets.get(key) || { tokens: this.capacity, at: now };
    b.tokens = Math.min(this.capacity, b.tokens + (now - b.at) * this.refillPerMs);
    b.at = now;
    this.buckets.set(key, b);
    if (this.buckets.size > 10_000) this.prune(now);
    if (b.tokens >= 1) { b.tokens -= 1; return { ok: true, retryAfterSeconds: 0 }; }
    return { ok: false, retryAfterSeconds: Math.ceil((1 - b.tokens) / this.refillPerMs / 1000) };
  }

  prune(now) {
    for (const [k, b] of this.buckets) if (b.tokens + (now - b.at) * this.refillPerMs >= this.capacity) this.buckets.delete(k);
  }
}
