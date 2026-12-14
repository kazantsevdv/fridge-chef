import { ApiError } from './errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

/** Простой fixed-window лимитер в памяти процесса. Для одного инстанса API этого достаточно. */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, now: number = Date.now()): void {
    if (this.buckets.size > 5000) this.cleanup(now);
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    if (bucket.count >= this.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      throw new ApiError(
        429,
        'RATE_LIMITED',
        `Слишком много запросов. Попробуйте снова через ${retryAfterSeconds} с.`,
        { 'retry-after': String(retryAfterSeconds) },
      );
    }
    bucket.count += 1;
  }

  private cleanup(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}
