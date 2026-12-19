package ru.kazantsevdv.fridgechef

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import ru.kazantsevdv.fridgechef.data.ApiJson
import ru.kazantsevdv.fridgechef.data.AssistantChatRequest
import ru.kazantsevdv.fridgechef.data.AssistantChatResponse
import ru.kazantsevdv.fridgechef.data.ErrorResponse
import ru.kazantsevdv.fridgechef.data.GenerateRecipeRequest
import ru.kazantsevdv.fridgechef.data.HealthResponse
import ru.kazantsevdv.fridgechef.data.MeResponse
import ru.kazantsevdv.fridgechef.data.MetaResponse
import ru.kazantsevdv.fridgechef.data.Recipe
import ru.kazantsevdv.fridgechef.data.RecipeListResponse
import ru.kazantsevdv.fridgechef.data.RecipeQueryResponse
import java.io.File

/**
 * Проверяет, что Kotlin-модели разбирают те же фикстуры, что и TypeScript-контракты.
 * Если контракт поменялся, а Android — нет, этот тест упадёт в CI.
 */
class ContractFixturesTest {
    private val fixturesDir: File by lazy {
        File(
            System.getProperty("contracts.fixtures.dir")
                ?: error("contracts.fixtures.dir is not set"),
        )
    }

    private fun <T> decode(name: String, deserializer: kotlinx.serialization.DeserializationStrategy<T>): T =
        ApiJson.decodeFromString(deserializer, File(fixturesDir, name).readText(Charsets.UTF_8))

    @Test
    fun catalogRecipeMatchesContract() {
        val recipe = decode("recipe-catalog.json", Recipe.serializer())
        assertEquals("catalog", recipe.source)
        assertNotNull(recipe.catalog)
        assertEquals("wb-1234", recipe.catalog?.id)
        assertTrue(recipe.meta.aiUsed)
        assertEquals("web", recipe.meta.client)
        assertEquals(5, recipe.ingredients.size)
        assertTrue(recipe.ingredients.any { it.pantry && it.have })
        assertNotNull(recipe.kbjuPerServing)
    }

    @Test
    fun generatedRecipeMatchesContract() {
        val recipe = decode("recipe-generated.json", Recipe.serializer())
        assertEquals("generated", recipe.source)
        assertNull(recipe.catalog)
        assertEquals("android", recipe.meta.client)
        assertEquals("recipes.generate.v1", recipe.meta.promptVersion)
        assertEquals(3, recipe.steps.size)
    }

    @Test
    fun recipeListMatchesContract() {
        val list = decode("recipe-list.json", RecipeListResponse.serializer())
        assertEquals(2, list.items.size)
        assertEquals(2, list.total)
        assertEquals(1000, list.catalogSize)
        assertEquals("generated", list.items.first().source)
    }

    @Test
    fun queryResponseMatchesContract() {
        val response = decode("recipe-query.json", RecipeQueryResponse.serializer())
        assertEquals(listOf("курица", "картофель", "лук"), response.parsed.ingredients)
        assertEquals(30, response.parsed.timeMinutes)
        assertEquals(2, response.parsed.servings)
        assertEquals("суп, без духовки", response.parsed.note)
        assertEquals("wb-2001", response.recipe.catalog?.id)
        assertEquals("catalog", response.recipe.source)
    }

    @Test
    fun metaHealthAndErrorMatchContract() {
        val meta = decode("meta.json", MetaResponse.serializer())
        assertEquals("fridge-chef", meta.appName)
        assertEquals(listOf(15, 30, 45, 60), meta.timeOptions)
        assertEquals(15, meta.limits.ingredientsMax)
        assertEquals(500, meta.limits.queryMaxLength)
        assertEquals(3, meta.limits.queryMinLength)
        assertTrue(meta.suggestedIngredients.contains("яйца"))
        assertTrue(meta.pantryAssumption.isNotBlank())

        val health = decode("health.json", HealthResponse.serializer())
        assertEquals("ok", health.status)
        assertEquals(1000, health.catalogSize)

        val error = decode("error.json", ErrorResponse.serializer())
        assertEquals("VALIDATION_ERROR", error.error.code)
        assertEquals("req_fixture_error", error.error.requestId)
    }

    @Test
    fun generateRequestSerializesToContractShape() {
        val request = GenerateRecipeRequest(
            ingredients = listOf("яйца", "помидоры"),
            timeMinutes = 30,
            servings = 2,
            note = "без духовки",
        )
        val text = ApiJson.encodeToString(GenerateRecipeRequest.serializer(), request)
        assertTrue(text.contains("\"timeMinutes\":30"))
        assertTrue(text.contains("\"servings\":2"))
        assertTrue(text.contains("\"note\":\"без духовки\""))
        assertTrue(text.contains("\"excludeCatalogIds\":[]"))
    }

    @Test
    fun assistantChatMatchesContract() {
        val response = decode("assistant-chat.json", AssistantChatResponse.serializer())
        assertEquals("awaiting_confirmation", response.status)
        assertEquals("web", response.client)
        assertEquals("assistant.tools.v1", response.promptVersion)
        assertEquals(2, response.toolCalls.size)
        assertEquals("search_recipes", response.toolCalls[0].name)
        assertEquals("ok", response.toolCalls[0].status)
        assertEquals("save_favorite", response.toolCalls[1].name)
        assertEquals("awaiting_confirmation", response.toolCalls[1].status)
        val pending = response.pendingConfirmation
        assertNotNull(pending)
        assertEquals("save_favorite", pending?.tool)
        assertEquals("pending", pending?.status)
        assertNull(pending?.resolvedAt)
        assertEquals(3, pending?.details?.size)
        assertEquals("wb-omelet", pending?.args?.get("recipeId")?.toString()?.trim('"'))
    }

    @Test
    fun assistantChatRequestOmitsNullConversationId() {
        val text = ApiJson.encodeToString(AssistantChatRequest.serializer(), AssistantChatRequest(message = "Привет"))
        assertTrue(text.contains("\"message\":\"Привет\""))
        assertTrue(!text.contains("conversationId"))
        val withConversation =
            ApiJson.encodeToString(AssistantChatRequest.serializer(), AssistantChatRequest("Привет", "conv_abc123"))
        assertTrue(withConversation.contains("\"conversationId\":\"conv_abc123\""))
    }

    @Test
    fun pluralRulesMatchRussian() {
        assertEquals("порция", portionsWord(1))
        assertEquals("порции", portionsWord(3))
        assertEquals("порций", portionsWord(5))
        assertEquals("порций", portionsWord(11))
        assertEquals("порция", portionsWord(21))
        assertEquals("порции", portionsWord(22))
        assertEquals("рецептов", recipesWord(1000))
    }

    @Test
    fun authMeMatchesContract() {
        val me = decode("auth-me.json", MeResponse.serializer())
        assertNotNull(me.user)
        assertEquals("alice@example.com", me.user?.email)
        assertEquals("Алиса", me.user?.name)
    }
}
