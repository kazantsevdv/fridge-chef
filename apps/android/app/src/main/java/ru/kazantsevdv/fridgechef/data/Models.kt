package ru.kazantsevdv.fridgechef.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/**
 * Модели повторяют контракт из packages/contracts (Zod-схемы / OpenAPI).
 * Совместимость с контрактом проверяется тестом ContractFixturesTest на общих фикстурах.
 */

@Serializable
data class Kbju(
    val kcal: Double,
    val protein: Double,
    val fat: Double,
    val carbs: Double,
)

@Serializable
data class RecipeIngredient(
    val name: String,
    val amount: String,
    val have: Boolean,
    val pantry: Boolean = false,
)

@Serializable
data class CatalogRef(
    val id: String,
    val title: String,
    val sourceName: String,
    val sourceUrl: String,
    val license: String,
    val revision: Int? = null,
)

@Serializable
data class RecipeMeta(
    val requestId: String,
    val client: String,
    val aiUsed: Boolean,
    val model: String? = null,
    val promptVersion: String? = null,
    val inputHash: String,
    val createdAt: String,
    val latencyMs: Int,
)

@Serializable
data class Recipe(
    val id: String,
    val source: String,
    val title: String,
    val description: String? = null,
    val timeMinutes: Int,
    val servings: Int,
    val ingredients: List<RecipeIngredient>,
    val steps: List<String>,
    val kbjuPerServing: Kbju? = null,
    val tip: String? = null,
    val reason: String,
    val catalog: CatalogRef? = null,
    val meta: RecipeMeta,
)

@Serializable
data class RecipeListResponse(
    val items: List<Recipe>,
    val total: Int,
    val catalogSize: Int,
)

@Serializable
data class HealthResponse(
    val status: String,
    val version: String,
    val catalogSize: Int,
    val catalogVersion: String,
    val time: String,
)

@Serializable
data class Limits(
    val ingredientsMin: Int,
    val ingredientsMax: Int,
    val ingredientMaxLength: Int,
    val noteMaxLength: Int,
    val queryMinLength: Int = 3,
    val queryMaxLength: Int = 500,
    val servingsMin: Int,
    val servingsMax: Int,
    val timeMinMinutes: Int,
    val timeMaxMinutes: Int,
)

@Serializable
data class MetaResponse(
    val appName: String,
    val version: String,
    val catalogSize: Int,
    val catalogVersion: String,
    val limits: Limits,
    val timeOptions: List<Int>,
    val suggestedIngredients: List<String>,
    val pantryAssumption: String,
)

@Serializable
data class ApiErrorBody(
    val code: String,
    val message: String,
    val requestId: String,
)

@Serializable
data class ErrorResponse(
    val error: ApiErrorBody,
)

@Serializable
data class GenerateRecipeRequest(
    val ingredients: List<String>,
    val timeMinutes: Int,
    val servings: Int,
    val note: String = "",
    val excludeCatalogIds: List<String> = emptyList(),
)

@Serializable
data class GenerateRecipeByQueryRequest(
    val query: String,
    val excludeCatalogIds: List<String> = emptyList(),
)

@Serializable
data class ParsedQuery(
    val ingredients: List<String>,
    val timeMinutes: Int,
    val servings: Int,
    val note: String = "",
)

@Serializable
data class RecipeQueryResponse(
    val recipe: Recipe,
    val parsed: ParsedQuery,
)

/* ------------------------------------------------------------------ */
/* AI-помощник: сообщения, трасса инструментов, подтверждения         */
/* ------------------------------------------------------------------ */

@Serializable
data class AssistantToolTrace(
    val id: String,
    val name: String,
    val args: JsonObject = JsonObject(emptyMap()),
    val status: String,
    val summary: String = "",
)

@Serializable
data class PendingAction(
    val id: String,
    val conversationId: String,
    val tool: String,
    val args: JsonObject = JsonObject(emptyMap()),
    val title: String,
    val summary: String,
    val details: List<String> = emptyList(),
    val status: String,
    val createdAt: String,
    val resolvedAt: String? = null,
)

@Serializable
data class AssistantMessage(
    val id: String,
    val role: String,
    val content: String,
    val createdAt: String,
    val client: String? = null,
    val toolCalls: List<AssistantToolTrace> = emptyList(),
    val confirmation: PendingAction? = null,
)

@Serializable
data class AssistantChatRequest(
    val message: String,
    val conversationId: String? = null,
)

@Serializable
data class AssistantConfirmRequest(
    val confirmationId: String,
    val approve: Boolean,
)

@Serializable
data class AssistantChatResponse(
    val conversationId: String,
    val reply: String,
    val status: String,
    val toolCalls: List<AssistantToolTrace> = emptyList(),
    val pendingConfirmation: PendingAction? = null,
    val model: String? = null,
    val promptVersion: String,
    val requestId: String,
    val client: String,
    val latencyMs: Int,
)

@Serializable
data class AssistantConversationResponse(
    val conversationId: String,
    val messages: List<AssistantMessage> = emptyList(),
    val pendingConfirmation: PendingAction? = null,
)

@Serializable
data class Favorite(
    val recipeId: String,
    val kind: String,
    val title: String,
    val timeMinutes: Int,
    val category: String? = null,
    val savedAt: String,
)

@Serializable
data class FavoritesResponse(
    val items: List<Favorite> = emptyList(),
    val total: Int = 0,
)

@Serializable
data class ShoppingItem(
    val id: String,
    val name: String,
    val amount: String = "",
    val done: Boolean = false,
    val sourceRecipeId: String? = null,
    val sourceTitle: String? = null,
    val createdAt: String,
    val updatedAt: String,
)

@Serializable
data class ShoppingListResponse(
    val items: List<ShoppingItem> = emptyList(),
    val total: Int = 0,
    val openCount: Int = 0,
)

const val ASSISTANT_MESSAGE_MAX_LENGTH = 1000
const val ASSISTANT_MESSAGE_MIN_LENGTH = 2

val DEFAULT_LIMITS = Limits(
    ingredientsMin = 1,
    ingredientsMax = 15,
    ingredientMaxLength = 40,
    noteMaxLength = 200,
    queryMinLength = 3,
    queryMaxLength = 500,
    servingsMin = 1,
    servingsMax = 8,
    timeMinMinutes = 10,
    timeMaxMinutes = 180,
)

val DEFAULT_TIME_OPTIONS = listOf(15, 30, 45, 60)

const val DEFAULT_PANTRY_NOTE =
    "Считаем, что соль, перец, вода и растительное масло у вас есть."

val DEFAULT_SUGGESTIONS = listOf(
    "яйца", "картофель", "курица", "помидоры", "сыр", "лук", "морковь", "рис",
    "макароны", "кабачок", "грибы", "молоко", "творог", "хлеб", "капуста", "фарш",
    "болгарский перец", "баклажан", "чеснок", "сметана", "сливочное масло", "лимон",
    "банан", "овсянка", "мука", "сахар", "яблоко", "рыба",
)

/* ------------------------------------------------------------------ */
/* Аккаунты и восстановление пароля                                     */
/* ------------------------------------------------------------------ */

@Serializable
data class User(
    val id: String,
    val email: String,
    val name: String = "",
    val createdAt: String,
)

@Serializable
data class AuthResponse(
    val user: User,
    val token: String,
    val expiresAt: String,
)

@Serializable
data class MeResponse(
    val user: User? = null,
)

@Serializable
data class RegisterRequest(
    val email: String,
    val password: String,
    val name: String = "",
)

@Serializable
data class LoginRequest(
    val email: String,
    val password: String,
)

@Serializable
data class LogoutResponse(
    val ok: Boolean = true,
)

@Serializable
data class ForgotPasswordRequest(
    val email: String,
)

@Serializable
data class ForgotPasswordResponse(
    val ok: Boolean = true,
    val delivery: String,
    val demoCode: String? = null,
)

@Serializable
data class ResetPasswordRequest(
    val email: String,
    val code: String,
    val password: String,
)

const val PASSWORD_MIN_LENGTH = 8
const val PASSWORD_MAX_LENGTH = 100
const val RESET_CODE_LENGTH = 6
