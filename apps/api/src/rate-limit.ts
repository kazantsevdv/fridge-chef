import { ApiError } from './errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Простой fixed-window лимитер в памяти процесса.
 * Поддерживает «вес» запроса: например, поиск одной фразой делает два обращения к LLM и стоит 2 единицы.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, cost = 1, now: number = Date.now()): void {
    if (cost <= 0) return;
    if (this.buckets.size > 5000) this.cleanup(now);

    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    }
    if (bucket.count + cost > this.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      const windowMinutes = Math.max(1, Math.round(this.windowMs / 60_000));
      throw new ApiError(
        429,
        'RATE_LIMITED',
        `Лимит запросов исчерпан: ${bucket.count} из ${this.max} за ${windowMinutes} мин. Попробуйте снова через ${retryAfterSeconds} с — или подберите рецепт вручную в каталоге без AI.`,
        {
          'retry-after': String(retryAfterSeconds),
          'x-ratelimit-limit': String(this.max),
          'x-ratelimit-reset': String(Math.ceil(bucket.resetAt / 1000)),
        },
      );
    }
    bucket.count += cost;
  }

  private cleanup(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}
