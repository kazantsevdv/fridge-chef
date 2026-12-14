package ru.kazantsevdv.fridgechef

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ru.kazantsevdv.fridgechef.data.ApiException
import ru.kazantsevdv.fridgechef.data.DEFAULT_LIMITS
import ru.kazantsevdv.fridgechef.data.DEFAULT_TIME_OPTIONS
import ru.kazantsevdv.fridgechef.data.FridgeApi
import ru.kazantsevdv.fridgechef.data.GenerateRecipeByQueryRequest
import ru.kazantsevdv.fridgechef.data.GenerateRecipeRequest
import ru.kazantsevdv.fridgechef.data.HealthResponse
import ru.kazantsevdv.fridgechef.data.Limits
import ru.kazantsevdv.fridgechef.data.MetaResponse
import ru.kazantsevdv.fridgechef.data.Recipe
import kotlin.math.abs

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
) {
    val limits: Limits get() = meta?.limits ?: DEFAULT_LIMITS
}

class AppViewModel(
    private val api: FridgeApi = FridgeApi(BuildConfig.API_BASE_URL),
) : ViewModel() {

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state.asStateFlow()

    private val whitespace = Regex("\\s+")

    init {
        loadInitial()
    }

    fun loadInitial() {
        viewModelScope.launch {
            var lastError: Throwable? = null
            val metaResult = attempt { api.meta() }.onFailure { lastError = it }
            val healthResult = attempt { api.health() }.onFailure { lastError = it }
            val historyResult = attempt { api.listRecipes() }.onFailure { lastError = it }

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
