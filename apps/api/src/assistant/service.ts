import { randomUUID } from 'node:crypto';
import {
  ASSISTANT_LIMITS,
  type AssistantChatResponse,
  type AssistantConversationResponse,
  type AssistantMessage,
  type AssistantToolTrace,
  type ClientKind,
  type PendingAction,
} from '@fridge-chef/contracts';
import { ApiError } from '../errors.js';
import { LlmBudgetExceededError } from '../ai/budget.js';
import {
  LlmInvalidOutputError,
  LlmUnavailableError,
  type LlmChatMessage,
  type LlmProvider,
  type LlmToolCall,
} from '../ai/provider.js';
import type { Catalog } from '../catalog.js';
import type { RecipeStore } from '../db.js';
import { formatRagContext, type KnowledgeBase } from '../rag.js';
import { ASSISTANT_PROMPT_VERSION, buildAssistantSystemPrompt } from './prompts.js';
import {
  ASSISTANT_TOOL_SPECS,
  ToolError,
  compactArgs,
  executeMutationTool,
  executeReadTool,
  isMutatingTool,
  isReadTool,
  prepareMutation,
  type ToolContext,
} from './tools.js';

interface PersistedConversation {
  version: 1;
  llmMessages: LlmChatMessage[];
  uiMessages: AssistantMessage[];
}

export interface AssistantServiceDeps {
  catalog: Catalog;
  store: RecipeStore;
  rag: KnowledgeBase;
  provider: LlmProvider;
}

export interface AssistantChatArgs {
  message: string;
  conversationId?: string;
  client: ClientKind;
  requestId: string;
  signal?: AbortSignal;
  /** Владелец диалога и личных данных: id пользователя или 'guest'. */
  ownerId?: string;
}

export interface AssistantConfirmArgs {
  confirmationId: string;
  approve: boolean;
  client: ClientKind;
  requestId: string;
  ownerId?: string;
}

const MAX_TOOL_RESULT_CHARS = 14_000;

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
}

function parseConversation(payloadJson: string): PersistedConversation {
  try {
    const parsed = JSON.parse(payloadJson) as Partial<PersistedConversation>;
    return {
      version: 1,
      llmMessages: Array.isArray(parsed.llmMessages) ? parsed.llmMessages : [],
      uiMessages: Array.isArray(parsed.uiMessages) ? parsed.uiMessages : [],
    };
  } catch {
    return { version: 1, llmMessages: [], uiMessages: [] };
  }
}

/** Оставляем хвост истории, начинающийся с сообщения пользователя, чтобы не разорвать пару tool_call → tool. */
function trimHistory(messages: LlmChatMessage[], max: number): LlmChatMessage[] {
  if (messages.length <= max) return messages;
  let start = messages.length - max;
  while (start < messages.length && messages[start]?.role !== 'user') start += 1;
  return start < messages.length ? messages.slice(start) : messages.slice(-max);
}

function parseToolArguments(
  raw: string,
): { ok: true; args: Record<string, unknown> } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, args: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, args: parsed as Record<string, unknown> };
    }
    return { ok: false, message: 'Аргументы инструмента должны быть JSON-объектом.' };
  } catch {
    return { ok: false, message: 'Аргументы инструмента — некорректный JSON. Передай корректный JSON-объект.' };
  }
}

function toolMessage(toolCall: LlmToolCall, payload: unknown): LlmChatMessage {
  let content = JSON.stringify(payload);
  if (content.length > MAX_TOOL_RESULT_CHARS) {
    content = `${content.slice(0, MAX_TOOL_RESULT_CHARS)}…`;
  }
  return { role: 'tool', toolCallId: toolCall.id, name: toolCall.name, content };
}

function errorPayload(tool: string, code: string, message: string): unknown {
  return { ok: false, tool, error: { code, message } };
}

function mapProviderError(error: unknown): ApiError | null {
  if (error instanceof LlmBudgetExceededError) {
    return new ApiError(
      429,
      'AI_BUDGET_EXCEEDED',
      'Дневной лимит обращений к AI исчерпан. Попробуйте завтра — каталог, избранное и список покупок остаются доступны.',
    );
  }
  if (error instanceof Error && error.name === 'LlmOverloadedError') {
    return new ApiError(
      503,
      'AI_OVERLOADED',
      'Сервис сейчас перегружен. Попробуйте ещё раз через несколько секунд.',
    );
  }
  if (error instanceof LlmUnavailableError) {
    return new ApiError(502, 'AI_UNAVAILABLE', 'AI-сервис сейчас недоступен. Попробуйте ещё раз чуть позже.');
  }
  if (error instanceof LlmInvalidOutputError) {
    return new ApiError(502, 'AI_INVALID_OUTPUT', 'AI вернул некорректный ответ. Попробуйте переформулировать запрос.');
  }
  return null;
}

export class AssistantService {
  constructor(private readonly deps: AssistantServiceDeps) {}

  private toolContext(client: ClientKind, requestId: string, ownerId: string): ToolContext {
    return {
      catalog: this.deps.catalog,
      store: this.deps.store,
      rag: this.deps.rag,
      client,
      requestId,
      ownerId,
    };
  }

  async chat(args: AssistantChatArgs): Promise<AssistantChatResponse> {
    const startedAt = Date.now();
    const now = new Date();
    const startedIso = now.toISOString();
    const { store, rag, provider } = this.deps;
    const ownerId = args.ownerId ?? 'guest';

    const existingRecord = args.conversationId ? store.getConversation(args.conversationId) : null;
    if (args.conversationId && (!existingRecord || existingRecord.userId !== ownerId)) {
      throw new ApiError(404, 'CONVERSATION_NOT_FOUND', 'Диалог не найден. Начните новый диалог.');
    }
    const persisted = existingRecord
      ? parseConversation(existingRecord.payloadJson)
      : { version: 1 as const, llmMessages: [], uiMessages: [] };
    const conversationId = existingRecord?.id ?? newId('conv');
    const createdAt = existingRecord?.createdAt ?? startedIso;

    const llmMessages: LlmChatMessage[] = [...persisted.llmMessages, { role: 'user', content: args.message }];
    const uiMessages: AssistantMessage[] = [
      ...persisted.uiMessages,
      {
        id: newId('msg'),
        role: 'user',
        content: args.message,
        createdAt: startedIso,
        client: args.client,
        toolCalls: [],
        confirmation: null,
      },
    ];

    const context = this.toolContext(args.client, args.requestId, ownerId);
    const ragPassages = rag.retrieve(args.message, 5);
    const systemPrompt = buildAssistantSystemPrompt(formatRagContext(ragPassages), startedIso);

    const trace: AssistantToolTrace[] = [];
    let pendingAction: PendingAction | null = null;
    let clarification: string | null = null;
    let finalReply: string | null = null;
    let status: AssistantChatResponse['status'] = 'completed';
    let model: string | null = null;

    for (let step = 0; step < ASSISTANT_LIMITS.maxSteps; step += 1) {
      let llmResponse;
      try {
        llmResponse = await provider.completeChat(
          {
            messages: [
              { role: 'system', content: systemPrompt },
              ...trimHistory(llmMessages, ASSISTANT_LIMITS.historyMessagesMax),
            ],
            tools: ASSISTANT_TOOL_SPECS,
            toolChoice: pendingAction ? 'none' : 'auto',
            temperature: 0.2,
            maxTokens: 800,
          },
          {
            signal: args.signal,
            meta: {
              operation: 'assistant_step',
              requestId: args.requestId,
              client: args.client,
              attempt: 1,
            },
          },
        );
      } catch (error) {
        if (pendingAction) {
          // Подтверждение уже создано — не теряем его из-за сбоя финальной реплики.
          break;
        }
        const mapped = mapProviderError(error);
        if (mapped) throw mapped;
        throw error;
      }

      model = llmResponse.model;
      const assistantMessage: LlmChatMessage = {
        role: 'assistant',
        content: llmResponse.content,
        ...(llmResponse.toolCalls.length > 0 ? { toolCalls: llmResponse.toolCalls } : {}),
      };
      llmMessages.push(assistantMessage);

      if (llmResponse.toolCalls.length === 0) {
        finalReply = llmResponse.content?.trim() || null;
        break;
      }

      if (pendingAction) {
        // После создания подтверждения инструменты модели не передаются; на всякий случай не исполняем их.
        for (const call of llmResponse.toolCalls) {
          llmMessages.push(
            toolMessage(
              call,
              errorPayload(call.name, 'CONFIRMATION_PENDING', 'Сначала пользователь должен подтвердить предыдущее действие.'),
            ),
          );
        }
        finalReply = llmResponse.content?.trim() || null;
        break;
      }

      let stopAfterBatch = false;
      for (const call of llmResponse.toolCalls) {
        if (clarification) {
          llmMessages.push(
            toolMessage(call, errorPayload(call.name, 'CLARIFICATION_ASKED', 'Сначала пользователь должен ответить на уточняющий вопрос.')),
          );
          continue;
        }
        if (pendingAction) {
          llmMessages.push(
            toolMessage(call, errorPayload(call.name, 'CONFIRMATION_PENDING', 'Сначала пользователь должен подтвердить предыдущее действие.')),
          );
          continue;
        }

        const parsedArgs = parseToolArguments(call.arguments);
        if (!parsedArgs.ok) {
          trace.push({
            id: call.id,
            name: call.name,
            args: {},
            status: 'error',
            summary: parsedArgs.message,
          });
          llmMessages.push(toolMessage(call, errorPayload(call.name, 'INVALID_ARGUMENTS', parsedArgs.message)));
          continue;
        }
        const rawArgs = parsedArgs.args;

        if (call.name === 'ask_clarification') {
          const question =
            typeof rawArgs.question === 'string' ? rawArgs.question.trim().slice(0, 400) : '';
          if (question.length < 3) {
            const message = 'Поле question обязательно: задай один короткий уточняющий вопрос пользователю.';
            trace.push({ id: call.id, name: call.name, args: compactArgs(rawArgs), status: 'error', summary: message });
            llmMessages.push(toolMessage(call, errorPayload(call.name, 'INVALID_ARGUMENTS', message)));
            continue;
          }
          trace.push({
            id: call.id,
            name: call.name,
            args: { question },
            status: 'ok',
            summary: question,
          });
          llmMessages.push(toolMessage(call, { ok: true, tool: call.name, question, note: 'Вопрос показан пользователю. Дождись ответа.' }));
          clarification = question;
          stopAfterBatch = true;
          continue;
        }

        if (isMutatingTool(call.name)) {
          try {
            const preview = prepareMutation(call.name, rawArgs, context);
            const action: PendingAction = {
              id: newId('conf'),
              conversationId,
              tool: call.name,
              args: preview.args,
              title: preview.title,
              summary: preview.summary,
              details: preview.details,
              status: 'pending',
              createdAt: new Date().toISOString(),
              resolvedAt: null,
            };
            store.createPendingAction(action, args.client, ownerId);
            pendingAction = action;
            trace.push({
              id: call.id,
              name: call.name,
              args: compactArgs(preview.args),
              status: 'awaiting_confirmation',
              summary: preview.summary,
            });
            llmMessages.push(
              toolMessage(call, {
                ok: true,
                tool: call.name,
                status: 'pending_confirmation',
                confirmationId: action.id,
                title: action.title,
                summary: action.summary,
                details: action.details,
                note: 'Действие НЕ выполнено. Пользователю показана карточка подтверждения. Кратко опиши, что изменится, и попроси подтвердить кнопкой.',
              }),
            );
          } catch (error) {
            const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
            const message =
              error instanceof ToolError
                ? error.message
                : 'Внутренняя ошибка инструмента. Сообщи пользователю, что действие не выполнено.';
            trace.push({ id: call.id, name: call.name, args: compactArgs(rawArgs), status: 'error', summary: message });
            llmMessages.push(toolMessage(call, errorPayload(call.name, code, message)));
          }
          continue;
        }

        if (isReadTool(call.name)) {
          try {
            const { result, summary } = executeReadTool(call.name, rawArgs, context);
            trace.push({ id: call.id, name: call.name, args: compactArgs(rawArgs), status: 'ok', summary });
            llmMessages.push(toolMessage(call, { ok: true, tool: call.name, result }));
          } catch (error) {
            const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
            const message =
              error instanceof ToolError
                ? error.message
                : 'Внутренняя ошибка инструмента. Сообщи пользователю, что операция не выполнена.';
            trace.push({ id: call.id, name: call.name, args: compactArgs(rawArgs), status: 'error', summary: message });
            llmMessages.push(toolMessage(call, errorPayload(call.name, code, message)));
          }
          continue;
        }

        const unknown = `Инструмент «${call.name}» не существует. Доступные инструменты: ${ASSISTANT_TOOL_SPECS.map((tool) => tool.name).join(', ')}.`;
        trace.push({ id: call.id, name: call.name, args: compactArgs(rawArgs), status: 'error', summary: unknown });
        llmMessages.push(toolMessage(call, errorPayload(call.name, 'UNKNOWN_TOOL', unknown)));
      }

      if (stopAfterBatch) break;
    }

    if (clarification) {
      finalReply = clarification;
      status = 'needs_clarification';
      llmMessages.push({ role: 'assistant', content: clarification });
    } else if (pendingAction) {
      status = 'awaiting_confirmation';
      if (!finalReply) {
        finalReply = `Предлагаю действие: ${pendingAction.summary}. Подтвердите его в карточке ниже — без вашего согласия я ничего не меняю.`;
      }
      // Если модель не оставила финальной реплики после карточки подтверждения — сохраняем её в транскрипт.
      const last = llmMessages[llmMessages.length - 1];
      if (!last || last.role !== 'assistant' || last.content !== finalReply) {
        llmMessages.push({ role: 'assistant', content: finalReply });
      }
    } else if (!finalReply) {
      finalReply = 'Не смог завершить обработку запроса. Уточните, пожалуйста, что именно нужно сделать.';
      llmMessages.push({ role: 'assistant', content: finalReply });
    }

    const finishedIso = new Date().toISOString();
    uiMessages.push({
      id: newId('msg'),
      role: 'assistant',
      content: finalReply,
      createdAt: finishedIso,
      client: args.client,
      toolCalls: trace,
      confirmation: pendingAction,
    });

    store.saveConversation({
      id: conversationId,
      createdAt,
      updatedAt: finishedIso,
      client: args.client,
      userId: ownerId,
      payloadJson: JSON.stringify({ version: 1, llmMessages, uiMessages } satisfies PersistedConversation),
    });

    return {
      conversationId,
      reply: finalReply,
      status,
      toolCalls: trace,
      pendingConfirmation: pendingAction,
      model,
      promptVersion: ASSISTANT_PROMPT_VERSION,
      requestId: args.requestId,
      client: args.client,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  async confirm(args: AssistantConfirmArgs): Promise<AssistantChatResponse> {
    const startedAt = Date.now();
    const { store } = this.deps;
    const ownerId = args.ownerId ?? 'guest';
    const action = store.getPendingAction(args.confirmationId);
    if (!action || store.getPendingActionOwner(action.id) !== ownerId) {
      throw new ApiError(404, 'CONFIRMATION_NOT_FOUND', 'Запрос на подтверждение не найден.');
    }
    if (action.status !== 'pending') {
      throw new ApiError(409, 'CONFIRMATION_ALREADY_RESOLVED', 'Это действие уже обработано.');
    }
    const createdMs = Date.parse(action.createdAt);
    if (Number.isFinite(createdMs) && Date.now() - createdMs > ASSISTANT_LIMITS.confirmationTtlMs) {
      store.resolvePendingAction(action.id, 'cancelled', { reason: 'expired' }, new Date().toISOString(), ownerId);
      throw new ApiError(
        409,
        'CONFIRMATION_EXPIRED',
        'Время на подтверждение истекло. Попросите помощника повторить действие.',
      );
    }

    const record = store.getConversation(action.conversationId);
    if (!record || record.userId !== ownerId) {
      throw new ApiError(404, 'CONVERSATION_NOT_FOUND', 'Диалог не найден.');
    }
    const persisted = parseConversation(record.payloadJson);
    const context = this.toolContext(args.client, args.requestId, ownerId);
    const nowIso = new Date().toISOString();

    let traceEntry: AssistantToolTrace;
    let reply: string;
    let uiContent: string;

    if (!args.approve) {
      const resolved = store.resolvePendingAction(action.id, 'cancelled', { cancelledBy: args.client }, nowIso, ownerId);
      if (!resolved) {
        throw new ApiError(409, 'CONFIRMATION_ALREADY_RESOLVED', 'Это действие уже обработано.');
      }
      traceEntry = {
        id: newId('confirm'),
        name: action.tool,
        args: compactArgs(action.args),
        status: 'cancelled',
        summary: `Отменено пользователем: ${action.summary}`,
      };
      reply = 'Хорошо, действие отменено — ничего не меняю.';
      uiContent = reply;
    } else {
      try {
        if (!isMutatingTool(action.tool)) {
          throw new ToolError('UNKNOWN_TOOL', `Инструмент «${action.tool}» не поддерживает изменение данных.`);
        }
        const execution = executeMutationTool(action.tool, action.args, context);
        store.resolvePendingAction(action.id, 'confirmed', execution.result, nowIso, ownerId);
        traceEntry = {
          id: newId('confirm'),
          name: action.tool,
          args: compactArgs(action.args),
          status: 'ok',
          summary: execution.summary,
        };
        reply = execution.reply;
        uiContent = reply;
      } catch (error) {
        const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
        const message =
          error instanceof ToolError ? error.message : 'Внутренняя ошибка при выполнении действия.';
        store.resolvePendingAction(action.id, 'failed', { code, message }, nowIso, ownerId);
        traceEntry = {
          id: newId('confirm'),
          name: action.tool,
          args: compactArgs(action.args),
          status: 'error',
          summary: `Не получилось: ${message}`,
        };
        reply = `Не получилось выполнить действие: ${message}`;
        uiContent = reply;
      }
    }

    const finishedIso = new Date().toISOString();
    const llmMessages: LlmChatMessage[] = [
      ...persisted.llmMessages,
      {
        role: 'user',
        content: `Пользователь ${args.approve ? 'подтвердил' : 'отменил'} действие «${action.title}» (${action.tool}).`,
      },
      { role: 'assistant', content: reply },
    ];
    const uiMessages: AssistantMessage[] = [
      ...persisted.uiMessages,
      {
        id: newId('msg'),
        role: 'assistant',
        content: uiContent,
        createdAt: finishedIso,
        client: args.client,
        toolCalls: [traceEntry],
        confirmation: null,
      },
    ];

    store.saveConversation({
      id: record.id,
      createdAt: record.createdAt,
      updatedAt: finishedIso,
      client: args.client,
      userId: ownerId,
      payloadJson: JSON.stringify({ version: 1, llmMessages, uiMessages } satisfies PersistedConversation),
    });

    return {
      conversationId: record.id,
      reply,
      status: 'completed',
      toolCalls: [traceEntry],
      pendingConfirmation: null,
      model: null,
      promptVersion: ASSISTANT_PROMPT_VERSION,
      requestId: args.requestId,
      client: args.client,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  getConversation(id: string, ownerId = 'guest'): AssistantConversationResponse {
    const record = this.deps.store.getConversation(id);
    if (!record || record.userId !== ownerId) {
      throw new ApiError(404, 'CONVERSATION_NOT_FOUND', 'Диалог не найден.');
    }
    const persisted = parseConversation(record.payloadJson);
    const messages = persisted.uiMessages.map((message) => {
      if (!message.confirmation) return message;
      const fresh = this.deps.store.getPendingAction(message.confirmation.id);
      return fresh ? { ...message, confirmation: fresh } : message;
    });
    return {
      conversationId: id,
      messages,
      pendingConfirmation: this.deps.store.getLatestPendingAction(id, ownerId),
    };
  }
}
