@file:OptIn(ExperimentalLayoutApi::class)

package ru.kazantsevdv.fridgechef

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.MenuBook
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.ShoppingBasket
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import ru.kazantsevdv.fridgechef.data.ASSISTANT_MESSAGE_MIN_LENGTH
import ru.kazantsevdv.fridgechef.data.AssistantMessage
import ru.kazantsevdv.fridgechef.data.AssistantToolTrace
import ru.kazantsevdv.fridgechef.data.PendingAction
import ru.kazantsevdv.fridgechef.data.ShoppingItem
import ru.kazantsevdv.fridgechef.ui.theme.EyebrowStyle
import ru.kazantsevdv.fridgechef.ui.theme.FcColors

private val ASSISTANT_QUICK_PROMPTS = listOf(
    "Найди сырники до 30 минут и сохрани первый в избранное",
    "Сколько супов с курицей?",
    "Добавь в список покупок молоко 1 л и яйца 10 шт.",
    "Отметь молоко купленным",
    "Добавь продукты в список покупок",
    "Открой рецепт wb-nope-404 и скажи калории",
)

private val TOOL_LABELS = mapOf(
    "search_recipes" to "Поиск рецептов",
    "filter_recipes" to "Фильтр каталога",
    "count_recipes" to "Подсчёт рецептов",
    "get_recipe" to "Рецепт по id",
    "list_favorites" to "Избранное",
    "get_shopping_list" to "Список покупок",
    "save_favorite" to "Сохранить в избранное",
    "add_to_shopping_list" to "Добавить в список покупок",
    "update_shopping_item" to "Изменить список покупок",
    "ask_clarification" to "Уточняющий вопрос",
)

private fun traceStatusLabel(status: String): String = when (status) {
    "ok" -> "выполнено"
    "error" -> "ошибка"
    "awaiting_confirmation" -> "ждёт подтверждения"
    "cancelled" -> "отменено"
    else -> status
}

private fun traceStatusColor(status: String): Color = when (status) {
    "ok" -> FcColors.Green
    "error" -> FcColors.Danger
    "awaiting_confirmation" -> FcColors.Amber
    else -> FcColors.Muted
}

private fun traceStatusBackground(status: String): Color = when (status) {
    "ok" -> FcColors.GreenSoft
    "error" -> FcColors.DangerSoft
    "awaiting_confirmation" -> FcColors.AmberSoft
    else -> FcColors.CreamDeep
}

@Composable
internal fun AssistantTab(state: UiState, viewModel: AppViewModel) {
    val listState = rememberLazyListState()
    val messageCount = state.assistantMessages.size

    LaunchedEffect(messageCount, state.assistantSending) {
        if (messageCount > 0 || state.assistantSending) {
            delay(80)
            val lastMessageIndex = 2 + messageCount - 1 + if (state.assistantSending) 1 else 0
            val maxIndex = listState.layoutInfo.totalItemsCount - 1
            if (maxIndex >= 0) {
                listState.animateScrollToItem(lastMessageIndex.coerceIn(0, maxIndex))
            }
        }
    }

    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().statusBarsPadding(),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 10.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (state.user == null) {
            item(key = "assistant-guest-hint") {
                Surface(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable { viewModel.openAuth("login") },
                    shape = RoundedCornerShape(16.dp),
                    color = FcColors.AmberSoft,
                    border = BorderStroke(1.dp, Color(0xFFECD9B6)),
                ) {
                    Text(
                        "Гостевой режим: диалоги, избранное и список покупок хранятся только на этом устройстве. Нажмите, чтобы войти и открыть их в аккаунте.",
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                        style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
                        color = FcColors.AmberInk,
                    )
                }
            }
        }
        item(key = "assistant-header") {
            AssistantHeader(state = state, onNewConversation = viewModel::startNewAssistantConversation)
        }
        item(key = "assistant-quick") {
            val busy = state.assistantSending || state.assistantConfirmingId != null
            AssistantQuickPrompts(enabled = !busy, onPick = { prompt -> viewModel.sendAssistantMessage(prompt) })
        }
        if (state.assistantMessages.isEmpty() && !state.assistantSending) {
            item(key = "assistant-empty") { AssistantEmptyCard() }
        }
        items(state.assistantMessages, key = { it.id }) { message ->
            AssistantMessageCard(
                message = message,
                confirmingId = state.assistantConfirmingId,
                onDecide = { action, approve -> viewModel.confirmAssistantAction(action, approve) },
            )
        }
        if (state.assistantSending) {
            item(key = "assistant-typing") { AssistantTypingCard() }
        }
        item(key = "assistant-input") { AssistantInputCard(state = state, viewModel = viewModel) }
        item(key = "assistant-favorites") {
            AssistantFavoritesCard(
                state = state,
                onRefresh = viewModel::refreshAssistantSidebar,
                onRemove = viewModel::removeFavorite,
                onClear = viewModel::clearFavorites,
            )
        }
        item(key = "assistant-shopping") {
            AssistantShoppingCard(
                state = state,
                onToggle = viewModel::toggleShoppingItem,
                onRemove = { item -> viewModel.removeShoppingItem(item.id) },
                onClear = viewModel::clearShoppingList,
            )
        }
    }
}

@Composable
private fun AssistantHeader(state: UiState, onNewConversation: () -> Unit) {
    val busy = state.assistantSending || state.assistantConfirmingId != null
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .clip(RoundedCornerShape(13.dp))
                    .background(FcColors.AccentSoft),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Rounded.AutoAwesome,
                    contentDescription = null,
                    tint = FcColors.AccentDeep,
                    modifier = Modifier.size(22.dp),
                )
            }
            Column(Modifier.weight(1f)) {
                Text(
                    "AI-помощник",
                    style = MaterialTheme.typography.headlineMedium,
                    color = FcColors.Ink,
                )
                Text(
                    "Инструменты · RAG · подтверждения",
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.Muted,
                )
            }
            if (state.assistantMessages.isNotEmpty() || state.assistantConversationId != null) {
                Surface(
                    onClick = onNewConversation,
                    enabled = !busy,
                    shape = RoundedCornerShape(13.dp),
                    color = Color.Transparent,
                    border = BorderStroke(1.dp, FcColors.Line),
                ) {
                    Text(
                        "Новый диалог",
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                        style = MaterialTheme.typography.labelMedium,
                        color = FcColors.InkSoft,
                    )
                }
            }
        }
        Text(
            "Помощник знает каталог рецептов, сам вызывает операции сервиса и спрашивает подтверждение перед изменениями.",
            style = MaterialTheme.typography.bodyMedium,
            color = FcColors.InkSoft,
        )
    }
}

@Composable
private fun AssistantQuickPrompts(enabled: Boolean, onPick: (String) -> Unit) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ASSISTANT_QUICK_PROMPTS.forEach { prompt ->
            Surface(
                onClick = { onPick(prompt) },
                enabled = enabled,
                shape = RoundedCornerShape(50),
                color = FcColors.CardSoft,
                border = BorderStroke(1.dp, FcColors.LineStrong),
            ) {
                Text(
                    prompt,
                    modifier = Modifier.padding(horizontal = 11.dp, vertical = 7.dp),
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp, lineHeight = 15.sp),
                    color = FcColors.InkSoft,
                )
            }
        }
    }
}

@Composable
private fun AssistantEmptyCard() {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = FcColors.CardSoft,
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "Спросите что угодно о рецептах, избранном и списке покупок",
                style = MaterialTheme.typography.titleSmall,
                color = FcColors.Ink,
            )
            Text(
                "Например: «Найди сырники до 30 минут и сохрани в избранное». Помощник сначала найдёт рецепт инструментом, затем предложит сохранить его и попросит подтверждение. Изменения происходят только после нажатия «Подтвердить».",
                style = MaterialTheme.typography.bodySmall,
                color = FcColors.InkSoft,
            )
        }
    }
}

@Composable
private fun AssistantTypingCard() {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(
            modifier = Modifier.size(28.dp).clip(CircleShape).background(FcColors.AccentSoft),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Rounded.AutoAwesome,
                contentDescription = null,
                tint = FcColors.AccentDeep,
                modifier = Modifier.size(15.dp),
            )
        }
        Surface(
            shape = RoundedCornerShape(6.dp, 16.dp, 16.dp, 16.dp),
            color = FcColors.CardSoft,
            border = BorderStroke(1.dp, FcColors.Line),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.size(14.dp),
                    color = FcColors.Accent,
                    strokeWidth = 2.dp,
                )
                Text(
                    "Думаю, какие инструменты вызвать…",
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.Muted,
                )
            }
        }
    }
}

@Composable
private fun AssistantMessageCard(
    message: AssistantMessage,
    confirmingId: String?,
    onDecide: (PendingAction, Boolean) -> Unit,
) {
    if (message.role == "user") {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
            Surface(
                shape = RoundedCornerShape(18.dp, 18.dp, 6.dp, 18.dp),
                color = FcColors.Ink,
            ) {
                Text(
                    message.content,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color(0xFFFFFDF8),
                )
            }
        }
        return
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(
            modifier = Modifier.size(28.dp).clip(CircleShape).background(FcColors.AccentSoft),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Rounded.AutoAwesome,
                contentDescription = null,
                tint = FcColors.AccentDeep,
                modifier = Modifier.size(15.dp),
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Surface(
                shape = RoundedCornerShape(6.dp, 16.dp, 16.dp, 16.dp),
                color = FcColors.CardSoft,
                border = BorderStroke(1.dp, FcColors.Line),
            ) {
                Text(
                    message.content,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    color = FcColors.Ink,
                )
            }
            message.toolCalls.forEach { call -> ToolTraceCard(call) }
            message.confirmation?.let { action ->
                ConfirmationCard(action = action, confirmingId = confirmingId, onDecide = onDecide)
            }
        }
    }
}

@Composable
private fun ToolTraceCard(call: AssistantToolTrace) {
    val argsText = call.args.toString().let { if (it.length > 140) it.take(139) + "…" else it }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = FcColors.Card.copy(alpha = 0.78f),
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    TOOL_LABELS[call.name] ?: call.name,
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.labelMedium,
                    color = FcColors.InkSoft,
                )
                Surface(shape = RoundedCornerShape(50), color = traceStatusBackground(call.status)) {
                    Text(
                        traceStatusLabel(call.status),
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, fontWeight = FontWeight.Bold),
                        color = traceStatusColor(call.status),
                    )
                }
            }
            Text(
                "${call.name} $argsText",
                style = MaterialTheme.typography.labelSmall.copy(
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    lineHeight = 14.sp,
                ),
                color = FcColors.Muted,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (call.summary.isNotBlank()) {
                Text(
                    call.summary,
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.InkSoft,
                )
            }
        }
    }
}

@Composable
private fun ConfirmationCard(
    action: PendingAction,
    confirmingId: String?,
    onDecide: (PendingAction, Boolean) -> Unit,
) {
    val pending = action.status == "pending"
    val background = when (action.status) {
        "confirmed" -> FcColors.GreenSoft
        "cancelled" -> FcColors.CardSoft
        "failed" -> FcColors.DangerSoft
        else -> Color(0xFFFFF7EF)
    }
    val borderColor = when (action.status) {
        "confirmed" -> Color(0xFFBFD7C7)
        "cancelled" -> FcColors.Line
        "failed" -> FcColors.DangerBorder
        else -> Color(0xFFE9CDB9)
    }
    val accentColor = when (action.status) {
        "confirmed" -> FcColors.Green
        "cancelled" -> FcColors.Muted
        "failed" -> FcColors.Danger
        else -> FcColors.Amber
    }
    val eyebrow = when (action.status) {
        "confirmed" -> "Подтверждено"
        "cancelled" -> "Отменено"
        "failed" -> "Не выполнено"
        else -> "Требуется подтверждение"
    }
    val resolvedText = when (action.status) {
        "confirmed" -> "Изменение выполнено"
        "cancelled" -> "Данные не изменены"
        "failed" -> "Действие вернуло ошибку — данные не изменены"
        else -> ""
    }

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = background,
        border = BorderStroke(1.dp, borderColor),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Text(
                eyebrow.uppercase(),
                style = EyebrowStyle.copy(fontSize = 10.5.sp, letterSpacing = 1.sp),
                color = accentColor,
            )
            Text(action.title, style = MaterialTheme.typography.titleMedium, color = FcColors.Ink)
            Text(action.summary, style = MaterialTheme.typography.bodyMedium, color = FcColors.InkSoft)
            action.details.forEach { line ->
                Text("• $line", style = MaterialTheme.typography.bodySmall, color = FcColors.InkSoft)
            }
            if (pending) {
                Row(
                    modifier = Modifier.padding(top = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Button(
                        onClick = { onDecide(action, true) },
                        enabled = confirmingId == null,
                        shape = RoundedCornerShape(11.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = FcColors.Accent,
                            contentColor = Color.White,
                        ),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                    ) {
                        if (confirmingId == action.id) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(14.dp),
                                color = Color.White,
                                strokeWidth = 2.dp,
                            )
                            Spacer(Modifier.width(6.dp))
                        }
                        Text("Подтвердить", style = MaterialTheme.typography.labelMedium)
                    }
                    OutlinedButton(
                        onClick = { onDecide(action, false) },
                        enabled = confirmingId == null,
                        shape = RoundedCornerShape(11.dp),
                        border = BorderStroke(1.dp, FcColors.LineStrong),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = FcColors.InkSoft),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                    ) {
                        Text("Отменить", style = MaterialTheme.typography.labelMedium)
                    }
                }
            } else {
                Text(
                    resolvedText,
                    modifier = Modifier.padding(top = 4.dp),
                    style = MaterialTheme.typography.labelMedium,
                    color = accentColor,
                )
            }
        }
    }
}

@Composable
private fun AssistantInputCard(state: UiState, viewModel: AppViewModel) {
    val busy = state.assistantSending || state.assistantConfirmingId != null
    val canSend = !busy && state.assistantInput.trim().length >= ASSISTANT_MESSAGE_MIN_LENGTH
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, FcColors.Line),
        shadowElevation = 2.dp,
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            state.assistantError?.let { message ->
                AssistantErrorAlert(message = message, onDismiss = viewModel::dismissAssistantError)
            }
            OutlinedTextField(
                value = state.assistantInput,
                onValueChange = viewModel::onAssistantInputChange,
                modifier = Modifier.fillMaxWidth(),
                placeholder = {
                    Text(
                        "Например: добавь в список покупок молоко и яйца",
                        color = FcColors.Placeholder,
                        style = MaterialTheme.typography.bodySmall,
                    )
                },
                enabled = !state.assistantSending,
                maxLines = 3,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = FcColors.Accent,
                    unfocusedBorderColor = FcColors.LineStrong,
                    focusedContainerColor = Color(0xFFFFFEFB),
                    unfocusedContainerColor = Color(0xFFFFFEFB),
                    cursorColor = FcColors.Accent,
                ),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { viewModel.sendAssistantMessage() }),
            )
            Button(
                onClick = { viewModel.sendAssistantMessage() },
                enabled = canSend,
                modifier = Modifier.fillMaxWidth().height(50.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = FcColors.Accent,
                    contentColor = Color.White,
                    disabledContainerColor = FcColors.Accent.copy(alpha = 0.45f),
                    disabledContentColor = Color.White.copy(alpha = 0.85f),
                ),
            ) {
                if (state.assistantSending) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(17.dp),
                        color = Color.White,
                        strokeWidth = 2.dp,
                    )
                    Spacer(Modifier.width(8.dp))
                    Text("Думаю…", style = MaterialTheme.typography.labelLarge)
                } else {
                    Icon(Icons.Rounded.AutoAwesome, contentDescription = null, modifier = Modifier.size(17.dp))
                    Spacer(Modifier.width(7.dp))
                    Text("Отправить", style = MaterialTheme.typography.labelLarge)
                }
            }
            Text(
                "Модель сама выбирает инструменты и аргументы. Изменения — только после вашего подтверждения; при ошибке инструмента помощник честно сообщает о проблеме.",
                style = MaterialTheme.typography.bodySmall,
                color = FcColors.Muted,
            )
        }
    }
}

@Composable
private fun AssistantErrorAlert(message: String, onDismiss: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = FcColors.DangerSoft,
        border = BorderStroke(1.dp, FcColors.DangerBorder),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 12.dp, top = 10.dp, bottom = 10.dp, end = 4.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                Icons.Rounded.ErrorOutline,
                contentDescription = null,
                tint = FcColors.Danger,
                modifier = Modifier.size(18.dp),
            )
            Text(
                message,
                modifier = Modifier.weight(1f),
                style = MaterialTheme.typography.bodySmall,
                color = FcColors.DangerInk,
            )
            IconButton(onClick = onDismiss, modifier = Modifier.size(26.dp)) {
                Icon(
                    Icons.Rounded.Close,
                    contentDescription = "Закрыть",
                    tint = FcColors.DangerInk,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

@Composable
private fun AssistantFavoritesCard(
    state: UiState,
    onRefresh: () -> Unit,
    onRemove: (String) -> Unit,
    onClear: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    Icons.AutoMirrored.Rounded.MenuBook,
                    contentDescription = null,
                    tint = FcColors.InkSoft,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    "Избранное",
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.titleMedium,
                    color = FcColors.Ink,
                )
                Surface(shape = RoundedCornerShape(50), color = FcColors.AccentSoft) {
                    Text(
                        state.assistantFavoritesTotal.toString(),
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = FcColors.AccentDeep,
                    )
                }
                if (state.assistantFavorites.isNotEmpty()) {
                    Surface(
                        onClick = onClear,
                        enabled = !state.assistantSideLoading,
                        shape = RoundedCornerShape(10.dp),
                        color = Color.Transparent,
                    ) {
                        Text(
                            "Очистить",
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 5.dp),
                            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                            color = FcColors.Danger,
                        )
                    }
                }
                Surface(
                    onClick = onRefresh,
                    enabled = !state.assistantSideLoading,
                    shape = RoundedCornerShape(10.dp),
                    color = Color.Transparent,
                    border = BorderStroke(1.dp, FcColors.Line),
                ) {
                    Box(Modifier.padding(7.dp)) {
                        if (state.assistantSideLoading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(14.dp),
                                color = FcColors.Accent,
                                strokeWidth = 2.dp,
                            )
                        } else {
                            Icon(
                                Icons.Rounded.Refresh,
                                contentDescription = "Обновить",
                                tint = FcColors.InkSoft,
                                modifier = Modifier.size(15.dp),
                            )
                        }
                    }
                }
            }
            if (state.assistantFavorites.isEmpty()) {
                Text(
                    "Пока пусто — попросите помощника сохранить рецепт.",
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.Muted,
                )
            } else {
                state.assistantFavorites.forEach { favorite ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(1.dp),
                        ) {
                            Text(
                                favorite.title,
                                style = MaterialTheme.typography.titleSmall,
                                color = FcColors.Ink,
                            )
                            val meta = buildString {
                                append("${favorite.timeMinutes} мин")
                                favorite.category?.let { append(" · $it") }
                                append(" · ${favorite.recipeId}")
                            }
                            Text(meta, style = MaterialTheme.typography.bodySmall, color = FcColors.Muted)
                        }
                        IconButton(
                            onClick = { onRemove(favorite.recipeId) },
                            modifier = Modifier.size(28.dp),
                        ) {
                            Icon(
                                Icons.Rounded.Close,
                                contentDescription = "Удалить из избранного",
                                tint = FcColors.Muted,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AssistantShoppingCard(
    state: UiState,
    onToggle: (ShoppingItem) -> Unit,
    onRemove: (ShoppingItem) -> Unit,
    onClear: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    Icons.Rounded.ShoppingBasket,
                    contentDescription = null,
                    tint = FcColors.InkSoft,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    "Список покупок",
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.titleMedium,
                    color = FcColors.Ink,
                )
                Surface(shape = RoundedCornerShape(50), color = FcColors.AccentSoft) {
                    Text(
                        if (state.assistantShoppingOpenCount > 0) "${state.assistantShoppingOpenCount} купить" else "всё куплено",
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = FcColors.AccentDeep,
                    )
                }
                if (state.assistantShoppingItems.isNotEmpty()) {
                    Surface(
                        onClick = onClear,
                        enabled = !state.assistantSideLoading,
                        shape = RoundedCornerShape(10.dp),
                        color = Color.Transparent,
                    ) {
                        Text(
                            "Очистить",
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 5.dp),
                            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                            color = FcColors.Danger,
                        )
                    }
                }
            }
            if (state.assistantShoppingItems.isEmpty()) {
                Text(
                    "Список пуст — добавьте продукты из меню или попросите помощника.",
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.Muted,
                )
            } else {
                state.assistantShoppingItems.forEach { item ->
                    ShoppingItemRow(item = item, onToggle = { onToggle(item) }, onRemove = { onRemove(item) })
                }
            }
            Text(
                "Личные для аккаунта или этого устройства. Отмечайте купленное и удаляйте лишнее здесь или через помощника (с подтверждением).",
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp),
                color = FcColors.Muted,
            )
        }
    }
}

@Composable
private fun ShoppingItemRow(item: ShoppingItem, onToggle: () -> Unit, onRemove: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Surface(
            onClick = onToggle,
            shape = RoundedCornerShape(6.dp),
            color = if (item.done) FcColors.Green else Color.Transparent,
            border = BorderStroke(1.5.dp, if (item.done) FcColors.Green else FcColors.LineStrong),
        ) {
            Box(modifier = Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                if (item.done) {
                    Icon(
                        Icons.Rounded.Check,
                        contentDescription = "Вернуть в список покупок",
                        tint = Color.White,
                        modifier = Modifier.size(13.dp),
                    )
                }
            }
        }
        Text(
            item.name,
            modifier = Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
            color = if (item.done) FcColors.Muted else FcColors.Ink,
            textDecoration = if (item.done) TextDecoration.LineThrough else null,
        )
        if (item.amount.isNotBlank()) {
            Text(item.amount, style = MaterialTheme.typography.bodySmall, color = FcColors.Muted)
        }
        IconButton(onClick = onRemove, modifier = Modifier.size(26.dp)) {
            Icon(
                Icons.Rounded.Close,
                contentDescription = "Удалить из списка покупок",
                tint = FcColors.Muted,
                modifier = Modifier.size(15.dp),
            )
        }
    }
}
