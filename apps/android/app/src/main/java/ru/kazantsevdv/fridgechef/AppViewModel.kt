package ru.kazantsevdv.fridgechef

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ru.kazantsevdv.fridgechef.data.ASSISTANT_MESSAGE_MAX_LENGTH
import ru.kazantsevdv.fridgechef.data.ASSISTANT_MESSAGE_MIN_LENGTH
import ru.kazantsevdv.fridgechef.data.ApiException
import ru.kazantsevdv.fridgechef.data.AssistantChatRequest
import ru.kazantsevdv.fridgechef.data.AssistantConfirmRequest
import ru.kazantsevdv.fridgechef.data.AssistantMessage
import ru.kazantsevdv.fridgechef.data.AuthResponse
import ru.kazantsevdv.fridgechef.data.DEFAULT_LIMITS
import ru.kazantsevdv.fridgechef.data.DEFAULT_TIME_OPTIONS
import ru.kazantsevdv.fridgechef.data.Favorite
import ru.kazantsevdv.fridgechef.data.FridgeApi
import ru.kazantsevdv.fridgechef.data.GenerateRecipeByQueryRequest
import ru.kazantsevdv.fridgechef.data.GenerateRecipeRequest
import ru.kazantsevdv.fridgechef.data.HealthResponse
import ru.kazantsevdv.fridgechef.data.Limits
import ru.kazantsevdv.fridgechef.data.LoginRequest
import ru.kazantsevdv.fridgechef.data.MetaResponse
import ru.kazantsevdv.fridgechef.data.PASSWORD_MIN_LENGTH
import ru.kazantsevdv.fridgechef.data.PendingAction
import ru.kazantsevdv.fridgechef.data.Recipe
import ru.kazantsevdv.fridgechef.data.RegisterRequest
import ru.kazantsevdv.fridgechef.data.SessionStore
import ru.kazantsevdv.fridgechef.data.SharedPreferencesSessionStore
import ru.kazantsevdv.fridgechef.data.ShoppingItem
import ru.kazantsevdv.fridgechef.data.User
import ru.kazantsevdv.fridgechef.data.newGuestToken
import java.time.Instant
import kotlin.math.abs

data class AuthFormState(
    val visible: Boolean = false,
    val mode: String = "login",
    val email: String = "",
    val password: String = "",
    val name: String = "",
    val busy: Boolean = false,
    val error: String? = null,
)

data class UiState(
    val meta: MetaResponse? = null,
    val health: HealthResponse? = null,
    val query: String = "",
    val queryError: String? = null,
    val queryLoading: Boolean = false,
    val ingredients: List<String> = emptyList(),
    val input: String = "",
    val timeMinutes: Int = 30,
    val servings: Int = 2,
    val note: String = "",
    val recipe: Recipe? = null,
    val originHistory: Boolean = false,
    val loading: Boolean = false,
    val variantLoading: Boolean = false,
    val error: String? = null,
    val formError: String? = null,
    val history: List<Recipe> = emptyList(),
    val historyTotal: Int = 0,
    val historyLoading: Boolean = false,
    val historyLoaded: Boolean = false,
    val activeHistoryId: String? = null,
    val showAllSuggestions: Boolean = false,
    val lastRequest: GenerateRecipeRequest? = null,
    val excludeIds: List<String> = emptyList(),
    val assistantMessages: List<AssistantMessage> = emptyList(),
    val assistantInput: String = "",
    val assistantSending: Boolean = false,
    val assistantConfirmingId: String? = null,
    val assistantError: String? = null,
    val assistantConversationId: String? = null,
    val assistantFavorites: List<Favorite> = emptyList(),
    val assistantFavoritesTotal: Int = 0,
    val assistantShoppingItems: List<ShoppingItem> = emptyList(),
    val assistantShoppingOpenCount: Int = 0,
    val assistantSideLoading: Boolean = false,
    val user: User? = null,
    val auth: AuthFormState = AuthFormState(),
    val accountDialogVisible: Boolean = false,
) {
    val limits: Limits get() = meta?.limits ?: DEFAULT_LIMITS
}

class AppViewModel @JvmOverloads constructor(
    application: Application,
    private val api: FridgeApi = FridgeApi(BuildConfig.API_BASE_URL),
    private val sessionStore: SessionStore = SharedPreferencesSessionStore(application),
) : AndroidViewModel(application) {

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state.asStateFlow()

    private val whitespace = Regex("\\s+")

    init {
        sessionStore.loadToken()?.takeIf { it.isNotBlank() }?.let { api.authToken = it }
        val guest = sessionStore.loadGuestToken()?.takeIf { it.isNotBlank() }
            ?: newGuestToken().also { sessionStore.saveGuestToken(it) }
        api.guestToken = guest
        loadInitial()
        refreshAssistantSidebarSilently()
    }

    fun loadInitial() {
        viewModelScope.launch {
            var lastError: Throwable? = null
            val metaResult = attempt { api.meta() }.onFailure { lastError = it }
            val healthResult = attempt { api.health() }.onFailure { lastError = it }
            val historyResult = attempt { api.listRecipes() }.onFailure { lastError = it }
            val token = api.authToken
            val meResult = if (token != null) attempt { api.me() }.onFailure { lastError = it } else null
            val meResponse = meResult?.getOrNull()
            if (token != null && meResponse != null && meResponse.user == null) {
                // Токен истёк или отозван — возвращаемся в гостевой режим.
                api.authToken = null
                sessionStore.saveToken(null)
            }
            val resolvedUser: User? = when {
                token == null -> null
                meResponse != null -> meResponse.user
                else -> _state.value.user
            }

            val meta = metaResult.getOrNull()
            val health = healthResult.getOrNull()
            val list = historyResult.getOrNull()

            if (meta == null && health == null && list == null) {
                _state.update {
                    it.copy(
                        historyLoaded = true,
                        error = "Не удалось подключиться к серверу. ${(lastError ?: Exception()).userMessage()}",
                    )
                }
                return@launch
            }

            _state.update { current ->
                current.copy(
                    meta = meta ?: current.meta,
                    health = health ?: current.health,
                    history = list?.items ?: current.history,
                    historyTotal = list?.total ?: current.historyTotal,
                    historyLoaded = true,
                    timeMinutes = if (meta != null && current.timeMinutes !in meta.timeOptions) {
                        meta.timeOptions.firstOrNull() ?: current.timeMinutes
                    } else {
                        current.timeMinutes
                    },
                    error = null,
                    user = resolvedUser,
                )
            }
        }
    }

    fun onQueryChange(value: String) {
        val max = _state.value.limits.queryMaxLength
        _state.update { it.copy(query = value.take(max), queryError = null) }
    }

    fun submitQuery() {
        val current = _state.value
        if (current.loading || current.variantLoading || current.queryLoading) return
        val text = current.query.trim()
        val limits = current.limits
        if (text.length < limits.queryMinLength) {
            _state.update {
                it.copy(
                    queryError = "Опишите запрос чуть подробнее — например: «Хочу суп без духовки, у меня есть курица, картофель и лук».",
                )
            }
            return
        }
        _state.update { it.copy(queryLoading = true, loading = true, queryError = null, error = null, formError = null) }
        viewModelScope.launch {
            try {
                val response = api.generateRecipeByQuery(GenerateRecipeByQueryRequest(query = text))
                val parsed = response.parsed
                val options = _state.value.meta?.timeOptions ?: DEFAULT_TIME_OPTIONS
                val parsedTime = if (parsed.timeMinutes in options) {
                    parsed.timeMinutes
                } else {
                    options.minByOrNull { abs(it - parsed.timeMinutes) } ?: parsed.timeMinutes
                }
                val parsedServings = parsed.servings.coerceIn(limits.servingsMin, limits.servingsMax)
                _state.update { state ->
                    state.copy(
                        queryLoading = false,
                        loading = false,
                        recipe = response.recipe,
                        originHistory = false,
                        activeHistoryId = null,
                        ingredients = parsed.ingredients,
                        input = "",
                        timeMinutes = parsedTime,
                        servings = parsedServings,
                        note = parsed.note,
                        showAllSuggestions = false,
                        lastRequest = GenerateRecipeRequest(
                            ingredients = parsed.ingredients,
                            timeMinutes = parsedTime,
                            servings = parsedServings,
                            note = parsed.note,
                        ),
                        excludeIds = listOfNotNull(response.recipe.catalog?.id),
                        queryError = null,
                        error = null,
                        formError = null,
                    )
                }
                refreshHistorySilently()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update {
                    it.copy(queryLoading = false, loading = false, queryError = error.userMessage())
                }
            }
        }
    }

    fun onInputChange(value: String) {
        val max = _state.value.limits.ingredientMaxLength
        _state.update { it.copy(input = value.take(max + 1), formError = null) }
    }

    fun addIngredient(raw: String) {
        val value = raw.trim().replace(whitespace, " ")
        if (value.isEmpty()) return
        val current = _state.value
        val limits = current.limits
        when {
            value.length > limits.ingredientMaxLength -> {
                _state.update { it.copy(formError = "Название продукта — не длиннее ${limits.ingredientMaxLength} символов.") }
                return
            }
            current.ingredients.any { it.equals(value, ignoreCase = true) } -> {
                _state.update { it.copy(formError = "«$value» уже в списке.", input = "") }
                return
            }
            current.ingredients.size >= limits.ingredientsMax -> {
                _state.update { it.copy(formError = "Можно выбрать не больше ${limits.ingredientsMax} продуктов.") }
                return
            }
        }
        _state.update {
            it.copy(
                ingredients = it.ingredients + value,
                input = "",
                formError = null,
            )
        }
    }

    fun removeIngredient(name: String) {
        _state.update { it.copy(ingredients = it.ingredients - name, formError = null) }
    }

    fun setTime(minutes: Int) {
        _state.update { it.copy(timeMinutes = minutes) }
    }

    fun changeServings(delta: Int) {
        val limits = _state.value.limits
        _state.update {
            it.copy(servings = (it.servings + delta).coerceIn(limits.servingsMin, limits.servingsMax))
        }
    }

    fun onNoteChange(value: String) {
        val max = _state.value.limits.noteMaxLength
        _state.update { it.copy(note = value.take(max)) }
    }

    fun toggleSuggestions() {
        _state.update { it.copy(showAllSuggestions = !it.showAllSuggestions) }
    }

    fun dismissError() {
        _state.update { it.copy(error = null) }
    }

    fun submit() {
        val current = _state.value
        if (current.loading || current.variantLoading) return
        val limits = current.limits
        var selected = current.ingredients
        val pending = current.input.trim().replace(whitespace, " ")

        if (pending.isNotEmpty()) {
            if (pending.length > limits.ingredientMaxLength) {
                _state.update {
                    it.copy(formError = "Название продукта — не длиннее ${limits.ingredientMaxLength} символов.")
                }
                return
            }
            val duplicate = selected.any { it.equals(pending, ignoreCase = true) }
            if (!duplicate) {
                if (selected.size >= limits.ingredientsMax) {
                    _state.update {
                        it.copy(formError = "Можно выбрать не больше ${limits.ingredientsMax} продуктов.")
                    }
                    return
                }
                selected = selected + pending
            }
        }

        if (selected.isEmpty()) {
            _state.update {
                it.copy(
                    ingredients = selected,
                    input = "",
                    formError = "Добавьте хотя бы один продукт — например, яйца или картофель.",
                )
            }
            return
        }

        val request = GenerateRecipeRequest(
            ingredients = selected,
            timeMinutes = current.timeMinutes,
            servings = current.servings,
            note = current.note.trim(),
        )
        _state.update {
            it.copy(
                ingredients = selected,
                input = "",
                lastRequest = request,
                formError = null,
                queryError = null,
            )
        }
        generate(request.copy(excludeCatalogIds = emptyList()), variant = false)
    }

    fun variant() {
        val current = _state.value
        if (current.loading || current.variantLoading) return
        val base = current.lastRequest ?: return
        val exclude = (listOfNotNull(current.recipe?.catalog?.id) + current.excludeIds)
            .distinct()
            .take(MAX_EXCLUDE_IDS)
        generate(base.copy(excludeCatalogIds = exclude), variant = true)
    }

    fun openHistory(item: Recipe) {
        _state.update {
            it.copy(
                recipe = item,
                originHistory = true,
                activeHistoryId = item.id,
                error = null,
            )
        }
    }

    fun onAssistantInputChange(value: String) {
        _state.update {
            it.copy(
                assistantInput = value.take(ASSISTANT_MESSAGE_MAX_LENGTH),
                assistantError = null,
            )
        }
    }

    fun dismissAssistantError() {
        _state.update { it.copy(assistantError = null) }
    }

    fun startNewAssistantConversation() {
        val current = _state.value
        if (current.assistantSending || current.assistantConfirmingId != null) return
        _state.update {
            it.copy(
                assistantMessages = emptyList(),
                assistantConversationId = null,
                assistantError = null,
            )
        }
    }

    fun sendAssistantMessage(raw: String? = null) {
        val current = _state.value
        if (current.assistantSending || current.assistantConfirmingId != null) return
        val text = (raw ?: current.assistantInput).trim()
        if (text.length < ASSISTANT_MESSAGE_MIN_LENGTH) {
            _state.update { it.copy(assistantError = "Напишите сообщение чуть подробнее.") }
            return
        }
        val userMessage = AssistantMessage(
            id = "local_user_${System.currentTimeMillis()}",
            role = "user",
            content = text,
            createdAt = Instant.now().toString(),
            client = "android",
            toolCalls = emptyList(),
            confirmation = null,
        )
        val conversationId = current.assistantConversationId
        _state.update {
            it.copy(
                assistantMessages = it.assistantMessages + userMessage,
                assistantInput = "",
                assistantSending = true,
                assistantError = null,
            )
        }
        viewModelScope.launch {
            try {
                val response = api.chatWithAssistant(
                    AssistantChatRequest(message = text, conversationId = conversationId),
                )
                val assistantMessage = AssistantMessage(
                    id = "local_assistant_${System.currentTimeMillis()}",
                    role = "assistant",
                    content = response.reply,
                    createdAt = Instant.now().toString(),
                    client = response.client,
                    toolCalls = response.toolCalls,
                    confirmation = response.pendingConfirmation,
                )
                _state.update {
                    it.copy(
                        assistantSending = false,
                        assistantConversationId = response.conversationId,
                        assistantMessages = it.assistantMessages + assistantMessage,
                    )
                }
                refreshAssistantSidebarSilently()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update {
                    it.copy(assistantSending = false, assistantError = error.userMessage())
                }
            }
        }
    }

    fun confirmAssistantAction(action: PendingAction, approve: Boolean) {
        if (_state.value.assistantConfirmingId != null) return
        _state.update { it.copy(assistantConfirmingId = action.id, assistantError = null) }
        viewModelScope.launch {
            try {
                val response = api.confirmAssistantAction(
                    AssistantConfirmRequest(confirmationId = action.id, approve = approve),
                )
                val resultStatus = response.toolCalls.firstOrNull()?.status
                val nextStatus = when {
                    !approve -> "cancelled"
                    resultStatus == "ok" -> "confirmed"
                    else -> "failed"
                }
                val resolvedAt = Instant.now().toString()
                val updatedMessages = _state.value.assistantMessages.map { message ->
                    val confirmation = message.confirmation
                    if (confirmation?.id == action.id) {
                        message.copy(confirmation = confirmation.copy(status = nextStatus, resolvedAt = resolvedAt))
                    } else {
                        message
                    }
                } + AssistantMessage(
                    id = "local_confirm_${System.currentTimeMillis()}",
                    role = "assistant",
                    content = response.reply,
                    createdAt = resolvedAt,
                    client = response.client,
                    toolCalls = response.toolCalls,
                    confirmation = null,
                )
                _state.update {
                    it.copy(
                        assistantConfirmingId = null,
                        assistantMessages = updatedMessages,
                    )
                }
                refreshAssistantSidebarSilently()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update {
                    it.copy(assistantConfirmingId = null, assistantError = error.userMessage())
                }
            }
        }
    }

    fun removeFavorite(recipeId: String) {
        viewModelScope.launch {
            try {
                val response = api.removeFavorite(recipeId)
                _state.update {
                    it.copy(
                        assistantFavorites = response.items,
                        assistantFavoritesTotal = response.total,
                        assistantError = null,
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update { it.copy(assistantError = error.userMessage()) }
            }
        }
    }

    fun clearFavorites() {
        viewModelScope.launch {
            try {
                val response = api.clearFavorites()
                _state.update {
                    it.copy(
                        assistantFavorites = response.items,
                        assistantFavoritesTotal = response.total,
                        assistantError = null,
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update { it.copy(assistantError = error.userMessage()) }
            }
        }
    }

    fun toggleShoppingItem(item: ShoppingItem) {
        viewModelScope.launch {
            try {
                val response = api.setShoppingItemDone(item.id, !item.done)
                _state.update {
                    it.copy(
                        assistantShoppingItems = response.items,
                        assistantShoppingOpenCount = response.openCount,
                        assistantError = null,
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update { it.copy(assistantError = error.userMessage()) }
            }
        }
    }

    fun removeShoppingItem(itemId: String) {
        viewModelScope.launch {
            try {
                val response = api.removeShoppingItem(itemId)
                _state.update {
                    it.copy(
                        assistantShoppingItems = response.items,
                        assistantShoppingOpenCount = response.openCount,
                        assistantError = null,
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update { it.copy(assistantError = error.userMessage()) }
            }
        }
    }

    fun clearShoppingList() {
        viewModelScope.launch {
            try {
                val response = api.clearShoppingList()
                _state.update {
                    it.copy(
                        assistantShoppingItems = response.items,
                        assistantShoppingOpenCount = response.openCount,
                        assistantError = null,
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update { it.copy(assistantError = error.userMessage()) }
            }
        }
    }

    fun refreshAssistantSidebar() {
        viewModelScope.launch {
            _state.update { it.copy(assistantSideLoading = true) }
            val favorites = attempt { api.listFavorites() }.getOrNull()
            val shopping = attempt { api.getShoppingList() }.getOrNull()
            _state.update {
                it.copy(
                    assistantSideLoading = false,
                    assistantFavorites = favorites?.items ?: it.assistantFavorites,
                    assistantFavoritesTotal = favorites?.total ?: it.assistantFavoritesTotal,
                    assistantShoppingItems = shopping?.items ?: it.assistantShoppingItems,
                    assistantShoppingOpenCount = shopping?.openCount ?: it.assistantShoppingOpenCount,
                )
            }
        }
    }

    private fun refreshAssistantSidebarSilently() {
        viewModelScope.launch {
            val favorites = attempt { api.listFavorites() }.getOrNull()
            val shopping = attempt { api.getShoppingList() }.getOrNull()
            if (favorites != null || shopping != null) {
                _state.update {
                    it.copy(
                        assistantFavorites = favorites?.items ?: it.assistantFavorites,
                        assistantFavoritesTotal = favorites?.total ?: it.assistantFavoritesTotal,
                        assistantShoppingItems = shopping?.items ?: it.assistantShoppingItems,
                        assistantShoppingOpenCount = shopping?.openCount ?: it.assistantShoppingOpenCount,
                    )
                }
            }
        }
    }

    fun refreshHistory() {
        viewModelScope.launch {
            _state.update { it.copy(historyLoading = true) }
            try {
                val list = api.listRecipes()
                _state.update {
                    it.copy(
                        history = list.items,
                        historyTotal = list.total,
                        historyLoading = false,
                        historyLoaded = true,
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update { it.copy(historyLoading = false, error = error.userMessage()) }
            }
        }
    }

    private fun generate(request: GenerateRecipeRequest, variant: Boolean) {
        viewModelScope.launch {
            _state.update {
                if (variant) {
                    it.copy(variantLoading = true, error = null)
                } else {
                    it.copy(loading = true, error = null)
                }
            }
            try {
                val result = api.generateRecipe(request)
                val exclude = (request.excludeCatalogIds + listOfNotNull(result.catalog?.id))
                    .distinct()
                    .take(MAX_EXCLUDE_IDS)
                _state.update {
                    it.copy(
                        loading = false,
                        variantLoading = false,
                        recipe = result,
                        originHistory = false,
                        activeHistoryId = null,
                        excludeIds = exclude,
                        error = null,
                    )
                }
                refreshHistorySilently()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update {
                    it.copy(
                        loading = false,
                        variantLoading = false,
                        error = error.userMessage(),
                    )
                }
            }
        }
    }

    private suspend fun refreshHistorySilently() {
        try {
            val list = api.listRecipes()
            _state.update { it.copy(history = list.items, historyTotal = list.total, historyLoaded = true) }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // Рецепт уже получен; история обновится при следующем действии.
        }
    }

    fun openAuth(mode: String = "login") {
        _state.update { it.copy(auth = AuthFormState(visible = true, mode = mode)) }
    }

    fun closeAuth() {
        _state.update { it.copy(auth = it.auth.copy(visible = false, error = null)) }
    }

    fun openAccount() {
        if (_state.value.user != null) {
            _state.update { it.copy(accountDialogVisible = true) }
        } else {
            openAuth("login")
        }
    }

    fun closeAccount() {
        _state.update { it.copy(accountDialogVisible = false) }
    }

    fun setAuthMode(mode: String) {
        _state.update { it.copy(auth = it.auth.copy(mode = mode, error = null)) }
    }

    fun onAuthEmailChange(value: String) {
        _state.update { it.copy(auth = it.auth.copy(email = value.take(254), error = null)) }
    }

    fun onAuthPasswordChange(value: String) {
        _state.update { it.copy(auth = it.auth.copy(password = value.take(100), error = null)) }
    }

    fun onAuthNameChange(value: String) {
        _state.update { it.copy(auth = it.auth.copy(name = value.take(60))) }
    }

    fun submitAuth() {
        val auth = _state.value.auth
        if (auth.busy || !auth.visible) return
        val email = auth.email.trim()
        if (!email.contains("@") || !email.contains(".")) {
            setAuthError("Укажите корректный email.")
            return
        }
        when (auth.mode) {
            "register" -> if (auth.password.length < PASSWORD_MIN_LENGTH) {
                setAuthError("Пароль должен быть не короче $PASSWORD_MIN_LENGTH символов.")
                return
            }
            "login" -> if (auth.password.isEmpty()) {
                setAuthError("Введите пароль.")
                return
            }
            else -> return
        }
        _state.update { it.copy(auth = it.auth.copy(busy = true, error = null)) }
        viewModelScope.launch {
            try {
                when (auth.mode) {
                    "register" -> applySession(api.register(RegisterRequest(email, auth.password, auth.name.trim())))
                    "login" -> applySession(api.login(LoginRequest(email, auth.password)))
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update { it.copy(auth = it.auth.copy(busy = false, error = error.userMessage())) }
            }
        }
    }

    fun logout() {
        if (_state.value.auth.busy) return
        _state.update { it.copy(accountDialogVisible = false, auth = it.auth.copy(visible = false)) }
        viewModelScope.launch {
            attempt { api.logout() }
            api.authToken = null
            sessionStore.saveToken(null)
            // После выхода начинаем новый пустой гостевой профиль этого устройства.
            val freshGuest = newGuestToken()
            sessionStore.saveGuestToken(freshGuest)
            api.guestToken = freshGuest
            _state.update { it.copy(user = null, auth = AuthFormState(), accountDialogVisible = false) }
            resetUserScopedData()
            loadInitial()
            refreshAssistantSidebarSilently()
        }
    }

    private fun setAuthError(message: String) {
        _state.update { it.copy(auth = it.auth.copy(error = message)) }
    }

    private fun applySession(response: AuthResponse) {
        api.authToken = response.token
        sessionStore.saveToken(response.token)
        _state.update { it.copy(user = response.user, auth = AuthFormState(), accountDialogVisible = false) }
        resetUserScopedData()
        loadInitial()
        refreshAssistantSidebarSilently()
    }

    private fun resetUserScopedData() {
        _state.update {
            it.copy(
                recipe = null,
                originHistory = false,
                activeHistoryId = null,
                history = emptyList(),
                historyTotal = 0,
                historyLoading = false,
                historyLoaded = false,
                excludeIds = emptyList(),
                lastRequest = null,
                error = null,
                queryError = null,
                formError = null,
                assistantMessages = emptyList(),
                assistantInput = "",
                assistantSending = false,
                assistantConfirmingId = null,
                assistantError = null,
                assistantConversationId = null,
                assistantFavorites = emptyList(),
                assistantFavoritesTotal = 0,
                assistantShoppingItems = emptyList(),
                assistantShoppingOpenCount = 0,
            )
        }
    }

    private suspend fun <T> attempt(block: suspend () -> T): Result<T> =
        try {
            Result.success(block())
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Result.failure(error)
        }

    private fun Throwable.userMessage(): String = when (this) {
        is ApiException -> if (requestId != null) "$message (код запроса: $requestId)" else (message ?: "Ошибка запроса")
        else -> message ?: "Неизвестная ошибка"
    }

    companion object {
        private const val MAX_EXCLUDE_IDS = 30
    }
}
