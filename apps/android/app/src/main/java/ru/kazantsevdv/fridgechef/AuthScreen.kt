package ru.kazantsevdv.fridgechef

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import ru.kazantsevdv.fridgechef.data.User
import ru.kazantsevdv.fridgechef.ui.theme.FcColors

private fun authTitle(mode: String): String = when (mode) {
    "register" -> "Создайте аккаунт"
    "forgot" -> "Восстановление пароля"
    "reset" -> "Новый пароль"
    else -> "Вход в аккаунт"
}

private fun authSubtitle(mode: String): String = when (mode) {
    "forgot" -> "Укажите email аккаунта — создадим одноразовый код на 15 минут. Наличие аккаунта не раскрывается."
    "reset" -> "Введите код из письма и новый пароль. Старые сессии закроются, вы сразу войдёте с новым паролем."
    else -> "История, избранное, список покупок и диалоги с помощником станут личными — их не увидят другие пользователи и гости."
}

private fun authButtonLabel(mode: String): String = when (mode) {
    "register" -> "Зарегистрироваться"
    "login" -> "Войти"
    "forgot" -> "Получить код"
    else -> "Сменить пароль и войти"
}

@Composable
private fun authFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedTextColor = FcColors.Ink,
    unfocusedTextColor = FcColors.Ink,
    focusedContainerColor = FcColors.Card,
    unfocusedContainerColor = FcColors.Card,
    disabledContainerColor = FcColors.CardSoft,
    cursorColor = FcColors.Accent,
    focusedBorderColor = FcColors.Accent,
    unfocusedBorderColor = FcColors.LineStrong,
    focusedLabelColor = FcColors.AccentDeep,
    unfocusedLabelColor = FcColors.Muted,
    disabledLabelColor = FcColors.Muted,
)

@Composable
private fun AuthField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    keyboardType: KeyboardType,
    password: Boolean = false,
    enabled: Boolean = true,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        singleLine = true,
        enabled = enabled,
        shape = RoundedCornerShape(14.dp),
        colors = authFieldColors(),
        visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType, imeAction = ImeAction.Next),
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun ModeTab(text: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(50),
        color = if (selected) FcColors.Ink else FcColors.CardSoft,
        border = BorderStroke(1.dp, if (selected) FcColors.Ink else FcColors.Line),
    ) {
        Text(
            text,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
            color = if (selected) FcColors.Card else FcColors.InkSoft,
        )
    }
}

@Composable
internal fun AuthDialog(state: AuthFormState, viewModel: AppViewModel) {
    if (!state.visible) return
    Dialog(onDismissRequest = viewModel::closeAuth) {
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = FcColors.Card,
            border = BorderStroke(1.dp, FcColors.Line),
            shadowElevation = 8.dp,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(20.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        authTitle(state.mode),
                        style = MaterialTheme.typography.titleLarge,
                        color = FcColors.Ink,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = viewModel::closeAuth) {
                        Icon(Icons.Rounded.Close, contentDescription = "Закрыть", tint = FcColors.Muted)
                    }
                }
                Text(
                    authSubtitle(state.mode),
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.Muted,
                )

                if (state.mode == "forgot" || state.mode == "reset") {
                    TextButton(
                        onClick = { viewModel.setAuthMode("login") },
                        contentPadding = PaddingValues(0.dp),
                    ) {
                        Text(
                            "← Вернуться ко входу",
                            color = FcColors.AccentDeep,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        ModeTab("Регистрация", selected = state.mode == "register") { viewModel.setAuthMode("register") }
                        ModeTab("Вход", selected = state.mode == "login") { viewModel.setAuthMode("login") }
                    }
                }

                if (state.mode == "register") {
                    AuthField(
                        label = "Имя (необязательно)",
                        value = state.name,
                        onValueChange = viewModel::onAuthNameChange,
                        keyboardType = KeyboardType.Text,
                        enabled = !state.busy,
                    )
                }
                AuthField(
                    label = "Email",
                    value = state.email,
                    onValueChange = viewModel::onAuthEmailChange,
                    keyboardType = KeyboardType.Email,
                    enabled = !state.busy,
                )

                if (state.mode == "login" || state.mode == "register") {
                    AuthField(
                        label = if (state.mode == "register") "Пароль (от 8 символов)" else "Пароль",
                        value = state.password,
                        onValueChange = viewModel::onAuthPasswordChange,
                        keyboardType = KeyboardType.Password,
                        password = true,
                        enabled = !state.busy,
                    )
                    if (state.mode == "login") {
                        TextButton(
                            onClick = { viewModel.setAuthMode("forgot") },
                            contentPadding = PaddingValues(0.dp),
                        ) {
                            Text(
                                "Забыли пароль?",
                                color = FcColors.AccentDeep,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }

                if (state.mode == "reset") {
                    state.info?.let { info ->
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (state.demoCode != null) FcColors.AmberSoft else FcColors.CardSoft,
                            border = BorderStroke(1.dp, FcColors.Line),
                        ) {
                            Text(
                                info,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                style = MaterialTheme.typography.bodySmall.copy(lineHeight = 18.sp),
                                color = if (state.demoCode != null) FcColors.AmberInk else FcColors.InkSoft,
                            )
                        }
                    }
                    AuthField(
                        label = "Код из письма",
                        value = state.code,
                        onValueChange = viewModel::onAuthCodeChange,
                        keyboardType = KeyboardType.Number,
                        enabled = !state.busy,
                    )
                    AuthField(
                        label = "Новый пароль",
                        value = state.newPassword,
                        onValueChange = viewModel::onAuthNewPasswordChange,
                        keyboardType = KeyboardType.Password,
                        password = true,
                        enabled = !state.busy,
                    )
                }

                state.error?.let { message ->
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = FcColors.DangerSoft,
                        border = BorderStroke(1.dp, FcColors.DangerBorder),
                    ) {
                        Text(
                            message,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            style = MaterialTheme.typography.bodySmall,
                            color = FcColors.DangerInk,
                        )
                    }
                }

                Button(
                    onClick = viewModel::submitAuth,
                    enabled = !state.busy,
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = FcColors.Accent,
                        contentColor = Color.White,
                        disabledContainerColor = FcColors.AccentSoft,
                        disabledContentColor = FcColors.AccentDeep,
                    ),
                ) {
                    if (state.busy) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            color = FcColors.AccentDeep,
                            strokeWidth = 2.dp,
                        )
                        Spacer(Modifier.size(8.dp))
                        Text("Подождите…", fontWeight = FontWeight.Bold)
                    } else {
                        Text(authButtonLabel(state.mode), fontWeight = FontWeight.Bold)
                    }
                }

                Text(
                    "Пароль хранится только как scrypt-хеш, сессия — в защищённом хранилище приложения (Bearer-токен, 30 дней).",
                    style = MaterialTheme.typography.labelSmall,
                    color = FcColors.Muted,
                )
            }
        }
    }
}

@Composable
internal fun AccountDialog(user: User, onLogout: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = FcColors.Card,
        title = { Text("Аккаунт", style = MaterialTheme.typography.titleLarge, color = FcColors.Ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    user.name.ifBlank { user.email },
                    style = MaterialTheme.typography.titleSmall,
                    color = FcColors.Ink,
                )
                Text(user.email, style = MaterialTheme.typography.bodySmall, color = FcColors.Muted)
                Text(
                    "История, избранное, список покупок и диалоги с помощником — личные для этого аккаунта.",
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.InkSoft,
                )
            }
        },
        confirmButton = {
            TextButton(onClick = onLogout) {
                Text("Выйти", color = FcColors.Danger, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Закрыть", color = FcColors.InkSoft)
            }
        },
    )
}
