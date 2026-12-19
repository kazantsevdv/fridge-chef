package ru.kazantsevdv.fridgechef.data

import android.app.Application
import android.content.Context

/** Хранилище токена сессии между запусками приложения. */
interface SessionStore {
    fun loadToken(): String?
    fun saveToken(token: String?)
}

class SharedPreferencesSessionStore(application: Application) : SessionStore {
    private val prefs = application.getSharedPreferences("fridge_chef_session", Context.MODE_PRIVATE)

    override fun loadToken(): String? = prefs.getString(KEY_TOKEN, null)

    override fun saveToken(token: String?) {
        prefs.edit().apply {
            if (token.isNullOrBlank()) remove(KEY_TOKEN) else putString(KEY_TOKEN, token)
        }.apply()
    }

    private companion object {
        const val KEY_TOKEN = "token"
    }
}
