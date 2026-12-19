import { createHash, timingSafeEqual } from 'node:crypto';
import {
  LlmUnavailableError,
  type LlmCallOptions,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmProvider,
} from '../ai/provider.js';

export type FaultMode = 'off' | 'fail_llm' | 'slow_llm';

interface FaultState {
  mode: FaultMode;
  delayMs: number;
  expiresAt: number;
  appliedAt: string | null;
}

/**
 * Управляемая инъекция сбоя для проверки мониторинга и агента-наблюдателя.
 * Включается только при заданном FAULT_INJECTION_TOKEN; запросы без верного токена отклоняются.
 */
export class FaultController {
  private state: FaultState = { mode: 'off', delayMs: 0, expiresAt: 0, appliedAt: null };

  constructor(private readonly token: string) {}

  get enabled(): boolean {
    return this.token.length > 0;
  }

  checkToken(candidate: string | undefined): boolean {
    if (!this.enabled || typeof candidate !== 'string') return false;
    // Сравниваем хеши фиксированной длины за постоянное время, чтобы не дать подобрать токен по таймингу.
    const actual = createHash('sha256').update(candidate).digest();
    const expected = createHash('sha256').update(this.token).digest();
    return timingSafeEqual(actual, expected);
  }

  set(options: { mode: FaultMode; delayMs?: number; durationSeconds?: number }): FaultState {
    if (options.mode === 'off') {
      this.state = { mode: 'off', delayMs: 0, expiresAt: 0, appliedAt: null };
      return this.state;
    }
    const delayMs = options.mode === 'slow_llm' ? Math.max(1, Math.round(options.delayMs ?? 2000)) : 0;
    const durationSeconds = Math.max(1, Math.round(options.durationSeconds ?? 120));
    this.state = {
      mode: options.mode,
      delayMs,
      expiresAt: Date.now() + durationSeconds * 1000,
      appliedAt: new Date().toISOString(),
    };
    return this.state;
  }

  active(now: number = Date.now()): FaultState | null {
    if (this.state.mode === 'off') return null;
    if (this.state.expiresAt <= now) {
      this.state = { mode: 'off', delayMs: 0, expiresAt: 0, appliedAt: null };
      return null;
    }
    return this.state;
  }
}

export class FaultInjectingProvider implements LlmProvider {
  readonly name: string;

  constructor(
    private readonly inner: LlmProvider,
    private readonly faults: FaultController,
  ) {
    this.name = inner.name;
  }

  private async applyFault(options?: LlmCallOptions): Promise<void> {
    const active = this.faults.active();
    if (!active) return;
    if (active.mode === 'fail_llm') {
      throw new LlmUnavailableError('Инъекция сбоя: модель недоступна');
    }
    if (active.mode === 'slow_llm') {
      const signal = options?.signal;
      if (signal?.aborted) throw new LlmUnavailableError('Модель не ответила вовремя');
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, active.delayMs);
        const onAbort = (): void => {
          clearTimeout(timer);
          reject(new LlmUnavailableError('Модель не ответила вовремя'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  async completeJson(request: LlmJsonRequest, options?: LlmCallOptions): Promise<LlmJsonResponse> {
    await this.applyFault(options);
    return this.inner.completeJson(request, options);
  }

  async completeChat(request: LlmChatRequest, options?: LlmCallOptions): Promise<LlmChatResponse> {
    await this.applyFault(options);
    return this.inner.completeChat(request, options);
  }
}
