package ru.kazantsevdv.fridgechef.data

import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL

val ApiJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    explicitNulls = false
    coerceInputValues = true
}

class ApiException(
    val status: Int,
    val code: String,
    val requestId: String?,
    message: String,
) : Exception(message)

/**
 * Тонкий HTTP-клиент к тому же API, что используют веб и smoke-тесты.
 * Заголовок X-Client: android попадает в метаданные каждого запроса на сервере.
 */
class FridgeApi(
    baseUrl: String,
    private val clientKind: String = "android",
    private val json: Json = ApiJson,
) {
    private val baseUrl: String = baseUrl.trim().trimEnd('/')

    /** Токен сессии (Bearer). Сохраняется в SharedPreferences после входа/регистрации. */
    @Volatile
    var authToken: String? = null

    /** Гостевой токен устройства: отдельный гостевой профиль на этом устройстве. */
    @Volatile
    var guestToken: String? = null

    suspend fun health(): HealthResponse =
        request("GET", "/health", null, HealthResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun meta(): MetaResponse =
        request("GET", "/meta", null, MetaResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun listRecipes(limit: Int = 20): RecipeListResponse =
        request("GET", "/recipes?limit=$limit", null, RecipeListResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun generateRecipe(body: GenerateRecipeRequest): Recipe =
        request(
            method = "POST",
            path = "/recipes",
            body = json.encodeToString(GenerateRecipeRequest.serializer(), body),
            serializer = Recipe.serializer(),
            readTimeoutMs = GENERATION_READ_TIMEOUT_MS,
        )

    /** Фраза «хочу то-то, у меня есть то-то»: сервер сам разберёт её и подберёт рецепт. */
    suspend fun generateRecipeByQuery(body: GenerateRecipeByQueryRequest): RecipeQueryResponse =
        request(
            method = "POST",
            path = "/recipes/query",
            body = json.encodeToString(GenerateRecipeByQueryRequest.serializer(), body),
            serializer = RecipeQueryResponse.serializer(),
            readTimeoutMs = GENERATION_READ_TIMEOUT_MS,
        )

    /** Сообщение встроенному AI-помощнику (агент с инструментами и RAG). */
    suspend fun chatWithAssistant(body: AssistantChatRequest): AssistantChatResponse =
        request(
            method = "POST",
            path = "/assistant/chat",
            body = json.encodeToString(AssistantChatRequest.serializer(), body),
            serializer = AssistantChatResponse.serializer(),
            readTimeoutMs = GENERATION_READ_TIMEOUT_MS,
        )

    /** Подтвердить или отменить действие помощника, меняющее данные. */
    suspend fun confirmAssistantAction(body: AssistantConfirmRequest): AssistantChatResponse =
        request(
            method = "POST",
            path = "/assistant/confirm",
            body = json.encodeToString(AssistantConfirmRequest.serializer(), body),
            serializer = AssistantChatResponse.serializer(),
            readTimeoutMs = GENERATION_READ_TIMEOUT_MS,
        )

    suspend fun getAssistantConversation(id: String): AssistantConversationResponse =
        request(
            method = "GET",
            path = "/assistant/conversations/${java.net.URLEncoder.encode(id, "UTF-8")}",
            body = null,
            serializer = AssistantConversationResponse.serializer(),
            readTimeoutMs = READ_TIMEOUT_MS,
        )

    suspend fun register(body: RegisterRequest): AuthResponse =
        request(
            method = "POST",
            path = "/auth/register",
            body = json.encodeToString(RegisterRequest.serializer(), body),
            serializer = AuthResponse.serializer(),
            readTimeoutMs = READ_TIMEOUT_MS,
        )

    suspend fun login(body: LoginRequest): AuthResponse =
        request(
            method = "POST",
            path = "/auth/login",
            body = json.encodeToString(LoginRequest.serializer(), body),
            serializer = AuthResponse.serializer(),
            readTimeoutMs = READ_TIMEOUT_MS,
        )

    suspend fun logout(): LogoutResponse =
        request("POST", "/auth/logout", null, LogoutResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun me(): MeResponse =
        request("GET", "/auth/me", null, MeResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun listFavorites(): FavoritesResponse =
        request("GET", "/favorites", null, FavoritesResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun removeFavorite(recipeId: String): FavoritesResponse =
        request(
            method = "DELETE",
            path = "/favorites/${java.net.URLEncoder.encode(recipeId, "UTF-8")}",
            body = null,
            serializer = FavoritesResponse.serializer(),
            readTimeoutMs = READ_TIMEOUT_MS,
        )

    suspend fun clearFavorites(): FavoritesResponse =
        request("DELETE", "/favorites", null, FavoritesResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun getShoppingList(): ShoppingListResponse =
        request("GET", "/shopping-list", null, ShoppingListResponse.serializer(), READ_TIMEOUT_MS)

    suspend fun setShoppingItemDone(itemId: String, done: Boolean): ShoppingListResponse =
        request(
            method = "POST",
            path = "/shopping-list/${java.net.URLEncoder.encode(itemId, "UTF-8")}/done",
            body = json.encodeToString(ShoppingItemDoneRequest.serializer(), ShoppingItemDoneRequest(done)),
            serializer = ShoppingListResponse.serializer(),
            readTimeoutMs = READ_TIMEOUT_MS,
        )

    suspend fun removeShoppingItem(itemId: String): ShoppingListResponse =
        request(
            method = "DELETE",
            path = "/shopping-list/${java.net.URLEncoder.encode(itemId, "UTF-8")}",
            body = null,
            serializer = ShoppingListResponse.serializer(),
            readTimeoutMs = READ_TIMEOUT_MS,
        )

    suspend fun clearShoppingList(): ShoppingListResponse =
        request("DELETE", "/shopping-list", null, ShoppingListResponse.serializer(), READ_TIMEOUT_MS)

    private suspend fun <T> request(
        method: String,
        path: String,
        body: String?,
        serializer: KSerializer<T>,
        readTimeoutMs: Int,
    ): T = withContext(Dispatchers.IO) {
        var connection: HttpURLConnection? = null
        try {
            connection = (URL(baseUrl + path).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = readTimeoutMs
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Client", clientKind)
                authToken?.takeIf { it.isNotBlank() }?.let { token ->
                    setRequestProperty("Authorization", "Bearer $token")
                }
                guestToken?.takeIf { it.isNotBlank() }?.let { token ->
                    setRequestProperty("X-Guest-Token", token)
                }
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
            }
            if (body != null) {
                connection.outputStream.use { stream -> stream.write(body.toByteArray(Charsets.UTF_8)) }
            }

            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()

            if (status !in 200..299) {
                val parsed = runCatching { json.decodeFromString(ErrorResponse.serializer(), text) }.getOrNull()
                if (parsed != null) {
                    throw ApiException(status, parsed.error.code, parsed.error.requestId, parsed.error.message)
                }
                throw ApiException(status, "HTTP_ERROR", null, "Сервер ответил ошибкой $status")
            }

            try {
                json.decodeFromString(serializer, text)
            } catch (error: Exception) {
                throw ApiException(status, "INVALID_RESPONSE", null, "Сервер вернул неожиданный ответ")
            }
        } catch (error: ApiException) {
            throw error
        } catch (error: SocketTimeoutException) {
            Log.w(TAG, "timeout: $method $path", error)
            throw ApiException(0, "TIMEOUT", null, "Сервер не ответил вовремя. Попробуйте ещё раз.")
        } catch (error: IOException) {
            Log.w(TAG, "network error: $method $path", error)
            throw ApiException(0, "NETWORK_ERROR", null, "Нет связи с сервером. Проверьте подключение к интернету.")
        } finally {
            connection?.disconnect()
        }
    }

    companion object {
        private const val TAG = "FridgeApi"
        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 15_000
        private const val GENERATION_READ_TIMEOUT_MS = 120_000
    }
}
