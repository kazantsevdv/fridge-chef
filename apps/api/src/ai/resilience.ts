import {
  LlmInvalidOutputError,
  LlmUnavailableError,
  type LlmCallOptions,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmProvider,
} from './provider.js';

export interface QueueOptions {
  maxConcurrent: number;
  maxQueue: number;
  waitTimeoutMs: number;
  onState?: (active: number, waiting: number) => void;
  onRejected?: (reason: 'queue_full' | 'queue_timeout') => void;
}

export class LlmOverloadedError extends LlmUnavailableError {
  constructor(message = 'Сервис перегружен: слишком много одновременных запросов к модели. Попробуйте чуть позже.') {
    super(message);
    this.name = 'LlmOverloadedError';
  }
}

interface Waiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  cleanup: () => void;
}

/**
 * Ограничивает число одновременных обращений к модели и держит ограниченную очередь.
 * При переполнении очереди сразу отдаёт понятную ошибку overloaded, а не копит запросы бесконечно.
 */
export class QueuedProvider implements LlmProvider {
  readonly name: string;
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly inner: LlmProvider,
    private readonly options: QueueOptions,
  ) {
    this.name = inner.name;
  }

  get state(): { active: number; waiting: number } {
    return { active: this.active, waiting: this.waiters.length };
  }

  private emit(): void {
    this.options.onState?.(this.active, this.waiters.length);
  }

  private async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw new LlmUnavailableError('Запрос отменён');
    if (this.active < this.options.maxConcurrent) {
      this.active += 1;
      this.emit();
      return () => this.release();
    }
    if (this.waiters.length >= this.options.maxQueue) {
      this.options.onRejected?.('queue_full');
      throw new LlmOverloadedError();
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve: () => {
          waiter.cleanup();
          this.active += 1;
          this.emit();
          resolve(() => this.release());
        },
        reject: (error) => {
          waiter.cleanup();
          reject(error);
        },
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          waiter.cleanup();
          this.emit();
          this.options.onRejected?.('queue_timeout');
          reject(
            new LlmUnavailableError(
              'Модель не ответила вовремя: истекло ожидание в очереди. Попробуйте ещё раз чуть позже.',
            ),
          );
        }, this.options.waitTimeoutMs),
        cleanup: () => {
          clearTimeout(waiter.timer);
          signal?.removeEventListener('abort', onAbort);
        },
      };
      const onAbort = (): void => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        waiter.reject(new LlmUnavailableError('Запрос отменён'));
        this.emit();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
      this.emit();
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    while (this.waiters.length > 0 && this.active < this.options.maxConcurrent) {
      const next = this.waiters.shift()!;
      next.resolve();
    }
    this.emit();
  }

  private async run<T>(
    call: (options?: LlmCallOptions) => Promise<T>,
    options?: LlmCallOptions,
  ): Promise<T> {
    const release = await this.acquire(options?.signal);
    try {
      return await call(options);
    } finally {
      release();
    }
  }

  completeJson(request: LlmJsonRequest, options?: LlmCallOptions): Promise<LlmJsonResponse> {
    return this.run((opts) => this.inner.completeJson(request, opts), options);
  }

  completeChat(request: LlmChatRequest, options?: LlmCallOptions): Promise<LlmChatResponse> {
    return this.run((opts) => this.inner.completeChat(request, opts), options);
  }
}

export interface ResilienceOptions {
  timeoutMs: number;
  maxRetries: number;
  retryBackoffMs: number;
  onRetry?: (operation: string, reason: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

function retryReason(error: unknown): string | null {
  if (!(error instanceof LlmUnavailableError)) return null;
  if (error instanceof LlmInvalidOutputError) return null;
  const name = error.name;
  if (name === 'LlmBudgetExceededError' || name === 'LlmOverloadedError') return null;
  const message = error.message;
  if (/вовремя|timeout/i.test(message)) return 'timeout';
  if (/HTTP 429|HTTP 5\d\d/i.test(message)) return 'provider_http';
  if (/связаться|network|fetch/i.test(message)) return 'network';
  return 'unavailable';
}

/**
 * Таймаут на попытку обращения к модели и повтор при временных сбоях
 * (таймаут, сетевая ошибка, HTTP 5xx/429). Бюджетные и перегрузочные ошибки не повторяются.
 */
export class ResilientProvider implements LlmProvider {
  readonly name: string;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly inner: LlmProvider,
    private readonly options: ResilienceOptions,
  ) {
    this.name = inner.name;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private async run<T>(
    call: (options?: LlmCallOptions) => Promise<T>,
    options?: LlmCallOptions,
  ): Promise<T> {
    const attempts = 1 + Math.max(0, Math.floor(this.options.maxRetries));
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const external = options?.signal;
      if (external?.aborted) throw new LlmUnavailableError('Запрос отменён');

      const controller = new AbortController();
      const onAbort = (): void => controller.abort();
      external?.addEventListener('abort', onAbort, { once: true });
      let timer: NodeJS.Timeout | undefined;
      try {
        const timeoutError = new LlmUnavailableError('Модель не ответила вовремя');
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(timeoutError);
          }, this.options.timeoutMs);
        });
        const callPromise = call({ ...options, signal: controller.signal });
        // Если после таймаута внутренний запрос всё же завершится ошибкой — не роняем процесс.
        callPromise.catch(() => undefined);
        return await Promise.race([callPromise, timeoutPromise]);
      } catch (error) {
        lastError = error;
        const reason = retryReason(error);
        if (attempt < attempts && reason && !external?.aborted) {
          this.options.onRetry?.(options?.meta?.operation ?? 'llm', reason);
          const delay = Math.max(0, this.options.retryBackoffMs) * attempt;
          if (delay > 0) await this.sleep(delay);
          continue;
        }
        throw error;
      } finally {
        if (timer) clearTimeout(timer);
        external?.removeEventListener('abort', onAbort);
      }
    }
    throw lastError;
  }

  completeJson(request: LlmJsonRequest, options?: LlmCallOptions): Promise<LlmJsonResponse> {
    return this.run((opts) => this.inner.completeJson(request, opts), options);
  }

  completeChat(request: LlmChatRequest, options?: LlmCallOptions): Promise<LlmChatResponse> {
    return this.run((opts) => this.inner.completeChat(request, opts), options);
  }
}
