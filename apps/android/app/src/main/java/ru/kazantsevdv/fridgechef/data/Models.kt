package ru.kazantsevdv.fridgechef.data

import kotlinx.serialization.Serializable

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
