package ru.kazantsevdv.fridgechef.data

import android.app.Application
import android.content.Context
import android.util.Base64
import java.security.SecureRandom

/** Хранилище токена сессии и гостевого токена устройства между запусками приложения. */
interface SessionStore {
    fun loadToken(): String?
    fun saveToken(token: String?)
    fun loadGuestToken(): String?
    fun saveGuestToken(token: String?)
}

class SharedPreferencesSessionStore(application: Application) : SessionStore {
    private val prefs = application.getSharedPreferences("fridge_chef_session", Context.MODE_PRIVATE)

    override fun loadToken(): String? = prefs.getString(KEY_TOKEN, null)

    override fun saveToken(token: String?) {
        prefs.edit().apply {
            if (token.isNullOrBlank()) remove(KEY_TOKEN) else putString(KEY_TOKEN, token)
        }.apply()
    }

    override fun loadGuestToken(): String? = prefs.getString(KEY_GUEST, null)

    override fun saveGuestToken(token: String?) {
        prefs.edit().apply {
            if (token.isNullOrBlank()) remove(KEY_GUEST) else putString(KEY_GUEST, token)
        }.apply()
    }

    private companion object {
        const val KEY_TOKEN = "token"
        const val KEY_GUEST = "guest_token"
    }
}

/** Случайный гостевой токен устройства (24 байта, base64url без паддинга — как fc_guest в вебе). */
fun newGuestToken(): String {
    val bytes = ByteArray(24)
    SecureRandom().nextBytes(bytes)
    return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
}
