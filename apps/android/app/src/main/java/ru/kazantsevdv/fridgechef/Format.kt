package ru.kazantsevdv.fridgechef

import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

private val RU_LOCALE: Locale = Locale.forLanguageTag("ru")

fun pluralRu(n: Int, one: String, few: String, many: String): String {
    val absValue = abs(n) % 100
    val last = absValue % 10
    return when {
        absValue in 11..14 -> many
        last == 1 -> one
        last in 2..4 -> few
        else -> many
    }
}

fun portionsWord(n: Int): String = pluralRu(n, "порция", "порции", "порций")
fun recipesWord(n: Int): String = pluralRu(n, "рецепт", "рецепта", "рецептов")
fun recordsWord(n: Int): String = pluralRu(n, "запись", "записи", "записей")

fun formatNumber(n: Int): String = NumberFormat.getIntegerInstance(RU_LOCALE).format(n)

fun formatDateTime(iso: String): String =
    try {
        val instant = Instant.parse(iso)
        DateTimeFormatter.ofPattern("d MMM, HH:mm", RU_LOCALE)
            .withZone(ZoneId.systemDefault())
            .format(instant)
    } catch (_: Exception) {
        ""
    }

fun clientLabel(client: String): String = when (client) {
    "web" -> "веб"
    "android" -> "Android"
    "api" -> "API"
    "test" -> "тест"
    else -> client
}

fun capitalizeRu(value: String): String =
    value.replaceFirstChar { if (it.isLowerCase()) it.titlecase(RU_LOCALE) else it.toString() }
