@file:OptIn(ExperimentalLayoutApi::class)

package ru.kazantsevdv.fridgechef

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.automirrored.rounded.MenuBook
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.People
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.RestaurantMenu
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.ShoppingBasket
import androidx.compose.material.icons.rounded.Timer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextFieldColors
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.launch
import ru.kazantsevdv.fridgechef.data.DEFAULT_PANTRY_NOTE
import ru.kazantsevdv.fridgechef.data.DEFAULT_SUGGESTIONS
import ru.kazantsevdv.fridgechef.data.DEFAULT_TIME_OPTIONS
import ru.kazantsevdv.fridgechef.data.Kbju
import ru.kazantsevdv.fridgechef.data.Recipe
import ru.kazantsevdv.fridgechef.data.RecipeIngredient
import ru.kazantsevdv.fridgechef.data.User
import ru.kazantsevdv.fridgechef.ui.theme.EyebrowStyle
import ru.kazantsevdv.fridgechef.ui.theme.FcColors
import ru.kazantsevdv.fridgechef.ui.theme.FridgeChefTheme
import ru.kazantsevdv.fridgechef.ui.theme.ItalicAccentSpan
import kotlin.math.roundToInt

private const val RESULT_INDEX = 4

@Composable
fun FridgeChefApp(viewModel: AppViewModel = viewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val homeListState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    val openFromHistory: (Recipe) -> Unit = { item ->
        viewModel.openHistory(item)
        tab = 0
        scope.launch { homeListState.animateScrollToItem(RESULT_INDEX) }
    }

    FridgeChefTheme {
        Scaffold(
            containerColor = FcColors.Cream,
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            bottomBar = {
                NavigationBar(containerColor = FcColors.Card, tonalElevation = 0.dp) {
                    val itemColors = NavigationBarItemDefaults.colors(
                        selectedIconColor = FcColors.AccentDeep,
                        selectedTextColor = FcColors.AccentDeep,
                        indicatorColor = FcColors.AccentSoft,
                        unselectedIconColor = FcColors.Muted,
                        unselectedTextColor = FcColors.Muted,
                    )
                    NavigationBarItem(
                        selected = tab == 0,
                        onClick = { tab = 0 },
                        icon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                        label = { Text("Подбор") },
                        colors = itemColors,
                    )
                    NavigationBarItem(
                        selected = tab == 1,
                        onClick = { tab = 1 },
                        icon = { Icon(Icons.Rounded.History, contentDescription = null) },
                        label = {
                            Text(if (state.historyTotal > 0) "История · ${state.historyTotal}" else "История")
                        },
                        colors = itemColors,
                    )
                    NavigationBarItem(
                        selected = tab == 2,
                        onClick = { tab = 2 },
                        icon = { Icon(Icons.Rounded.AutoAwesome, contentDescription = null) },
                        label = { Text("Помощник") },
                        colors = itemColors,
                    )
                }
            },
        ) { padding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .background(
                        Brush.verticalGradient(
                            listOf(Color(0xFFF9F5EE), FcColors.Cream, Color(0xFFF0E8DA)),
                        ),
                    ),
            ) {
                if (tab == 0) {
                    HomeTab(state = state, viewModel = viewModel, listState = homeListState)
                } else if (tab == 1) {
                    HistoryTab(
                        state = state,
                        onRefresh = viewModel::refreshHistory,
                        onDismissError = viewModel::dismissError,
                        onOpen = openFromHistory,
                    )
                } else {
                    AssistantTab(state = state, viewModel = viewModel)
                }
                if (state.auth.visible) {
                    AuthDialog(state = state.auth, viewModel = viewModel)
                }
                val accountUser = state.user
                if (state.accountDialogVisible && accountUser != null) {
                    AccountDialog(user = accountUser, onLogout = viewModel::logout, onDismiss = viewModel::closeAccount)
                }
            }
        }
    }
}

@Composable
private fun HomeTab(state: UiState, viewModel: AppViewModel, listState: LazyListState) {
    val meta = state.meta
    val timeOptions = meta?.timeOptions ?: DEFAULT_TIME_OPTIONS
    val suggestions = meta?.suggestedIngredients ?: DEFAULT_SUGGESTIONS
    val pantryNote = meta?.pantryAssumption ?: DEFAULT_PANTRY_NOTE
    val catalogSize = meta?.catalogSize ?: state.health?.catalogSize ?: 0
    val catalogVersion = meta?.catalogVersion ?: state.health?.catalogVersion
    val version = state.health?.version ?: meta?.version ?: "dev"

    LaunchedEffect(state.loading) {
        if (state.loading) {
            listState.animateScrollToItem(RESULT_INDEX)
        }
    }

    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().statusBarsPadding(),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 6.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item(key = "header") { Header(catalogSize, state.user, viewModel::openAccount) }
        if (state.user == null) {
            item(key = "guest-hint") { GuestHint(onLogin = { viewModel.openAuth("login") }) }
        }
        item(key = "hero") { Hero() }
        item(key = "query") { QueryCard(state = state, viewModel = viewModel) }
        item(key = "form") {
            FormCard(
                state = state,
                timeOptions = timeOptions,
                suggestions = suggestions,
                pantryNote = pantryNote,
                viewModel = viewModel,
            )
        }
        item(key = "result") { ResultSection(state, viewModel) }
        item(key = "footer") { Footer(version, catalogVersion) }
    }
}

@Composable
private fun Header(catalogSize: Int, user: User?, onAccountClick: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            modifier = Modifier
                .size(42.dp)
                .clip(RoundedCornerShape(13.dp))
                .background(Brush.linearGradient(listOf(Color(0xFFD16A3B), Color(0xFFA94720)))),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Rounded.RestaurantMenu,
                contentDescription = null,
                tint = Color(0xFFFFF8EE),
                modifier = Modifier.size(23.dp),
            )
        }
        Column(Modifier.weight(1f)) {
            Text(
                "Из холодильника",
                style = MaterialTheme.typography.titleMedium,
                color = FcColors.Ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                "FRIDGE-CHEF",
                style = MaterialTheme.typography.labelSmall.copy(
                    letterSpacing = 1.4.sp,
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.SemiBold,
                ),
                color = FcColors.Muted,
            )
        }
        Surface(
            shape = RoundedCornerShape(50),
            color = FcColors.Card.copy(alpha = 0.8f),
            border = BorderStroke(1.dp, FcColors.Line),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Icon(
                    Icons.AutoMirrored.Rounded.MenuBook,
                    contentDescription = null,
                    tint = FcColors.InkSoft,
                    modifier = Modifier.size(13.dp),
                )
                Text(
                    if (catalogSize > 0) formatNumber(catalogSize) else "каталог",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.5.sp,
                    ),
                    color = FcColors.InkSoft,
                )
            }
        }
        Surface(
            shape = RoundedCornerShape(50),
            color = if (user != null) FcColors.GreenSoft else FcColors.AccentSoft,
            border = BorderStroke(
                1.dp,
                if (user != null) FcColors.Green.copy(alpha = 0.28f) else FcColors.ChipBorder,
            ),
            modifier = Modifier.clickable(role = Role.Button, onClick = onAccountClick),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(
                    Icons.Rounded.Person,
                    contentDescription = null,
                    tint = if (user != null) FcColors.Green else FcColors.AccentDeep,
                    modifier = Modifier.size(14.dp),
                )
                Text(
                    if (user != null) user.name.ifBlank { user.email } else "Войти",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.5.sp,
                    ),
                    color = if (user != null) FcColors.Green else FcColors.AccentDeep,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.widthIn(max = 92.dp),
                )
            }
        }
    }
}

@Composable
private fun GuestHint(onLogin: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onLogin),
        shape = RoundedCornerShape(16.dp),
        color = FcColors.AmberSoft,
        border = BorderStroke(1.dp, Color(0xFFECD9B6)),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                Icons.Rounded.Person,
                contentDescription = null,
                tint = FcColors.Amber,
                modifier = Modifier.size(16.dp),
            )
            Text(
                "Гостевой режим: история, избранное и список покупок хранятся только на этом устройстве. Нажмите, чтобы войти или зарегистрироваться.",
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
                color = FcColors.AmberInk,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun Hero() {
    Column(
        modifier = Modifier.padding(top = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("AI-ПОДБОР РЕЦЕПТОВ", style = EyebrowStyle)
        Text(
            buildAnnotatedString {
                append("Что приготовить из того, ")
                withStyle(ItalicAccentSpan) { append("что есть?") }
            },
            style = MaterialTheme.typography.displaySmall,
        )
        Text(
            "Напишите одной фразой, что хотите приготовить и что есть дома, — или отметьте продукты вручную. Сервис выберет рецепт из открытого каталога или придумает новый.",
            style = MaterialTheme.typography.bodyMedium,
            color = FcColors.InkSoft,
        )
    }
}

@Composable
private fun QueryCard(state: UiState, viewModel: AppViewModel) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(24.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, FcColors.Line),
        shadowElevation = 3.dp,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(FcColors.AccentSoft),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        Icons.Rounded.AutoAwesome,
                        contentDescription = null,
                        tint = FcColors.AccentDeep,
                        modifier = Modifier.size(19.dp),
                    )
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        "Скажите словами, что хотите приготовить",
                        style = MaterialTheme.typography.titleSmall,
                        color = FcColors.Ink,
                    )
                    Text(
                        "Например: «Хочу суп без духовки, у меня есть курица, картофель и лук»",
                        style = MaterialTheme.typography.bodySmall,
                        color = FcColors.Muted,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
            }
            OutlinedTextField(
                value = state.query,
                onValueChange = viewModel::onQueryChange,
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Хочу…, у меня есть…") },
                minLines = 2,
                maxLines = 4,
                shape = RoundedCornerShape(14.dp),
                enabled = !state.loading && !state.variantLoading,
                colors = fcTextFieldColors(),
            )
            state.queryError?.let { message ->
                Surface(shape = RoundedCornerShape(12.dp), color = FcColors.DangerSoft) {
                    Text(
                        message,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp),
                        color = FcColors.Danger,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
            PrimaryButton(
                text = if (state.queryLoading) "Разбираем запрос…" else "Найти рецепт по описанию",
                loading = state.queryLoading,
                enabled = !state.loading && !state.variantLoading && state.query.isNotBlank(),
                onClick = viewModel::submitQuery,
            )
        }
    }
}

@Composable
private fun FormCard(
    state: UiState,
    timeOptions: List<Int>,
    suggestions: List<String>,
    pantryNote: String,
    viewModel: AppViewModel,
) {
    val limits = state.limits
    val remaining = suggestions.filter { suggestion ->
        state.ingredients.none { it.equals(suggestion, ignoreCase = true) }
    }
    val shown = if (state.showAllSuggestions) remaining else remaining.take(12)

    Surface(
        shape = RoundedCornerShape(24.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, FcColors.Line),
        shadowElevation = 3.dp,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Что есть в холодильнике?",
                    style = MaterialTheme.typography.titleSmall,
                    color = FcColors.Ink,
                )
                Text(
                    "${state.ingredients.size}/${limits.ingredientsMax}",
                    style = MaterialTheme.typography.labelMedium,
                    color = FcColors.Muted,
                )
            }

            if (state.ingredients.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                    verticalArrangement = Arrangement.spacedBy(7.dp),
                ) {
                    state.ingredients.forEach { name ->
                        SelectedChip(name = name, onRemove = { viewModel.removeIngredient(name) })
                    }
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = state.input,
                    onValueChange = viewModel::onInputChange,
                    modifier = Modifier.weight(1f),
                    placeholder = {
                        Text(
                            "Например, кабачок",
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(13.dp),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { viewModel.addIngredient(state.input) }),
                    colors = fcTextFieldColors(),
                )
                AddSquareButton(
                    enabled = state.input.isNotBlank(),
                    onClick = { viewModel.addIngredient(state.input) },
                )
            }

            if (remaining.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Часто выбирают:",
                        style = MaterialTheme.typography.labelMedium,
                        color = FcColors.Muted,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        shown.forEach { suggestion ->
                            SuggestionChip(text = suggestion, onClick = { viewModel.addIngredient(suggestion) })
                        }
                    }
                    if (remaining.size > 12) {
                        Text(
                            text = if (state.showAllSuggestions) "Свернуть" else "Ещё ${remaining.size - 12}",
                            color = FcColors.AccentDeep,
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable(onClick = viewModel::toggleSuggestions)
                                .padding(vertical = 2.dp),
                        )
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    "Сколько есть времени?",
                    style = MaterialTheme.typography.labelLarge,
                    color = FcColors.Ink,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    timeOptions.forEach { option ->
                        TimeChip(
                            text = "$option мин",
                            selected = state.timeMinutes == option,
                            modifier = Modifier.weight(1f),
                            onClick = { viewModel.setTime(option) },
                        )
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Порции", style = MaterialTheme.typography.labelLarge, color = FcColors.Ink)
                ServingsStepper(
                    servings = state.servings,
                    min = limits.servingsMin,
                    max = limits.servingsMax,
                    onChange = viewModel::changeServings,
                )
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text("Пожелание", style = MaterialTheme.typography.labelLarge, color = FcColors.Ink)
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "необязательно",
                        style = MaterialTheme.typography.bodySmall,
                        color = FcColors.Muted,
                    )
                }
                OutlinedTextField(
                    value = state.note,
                    onValueChange = viewModel::onNoteChange,
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = {
                        Text(
                            "Например: без духовки, хочу суп, сытно",
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(13.dp),
                    colors = fcTextFieldColors(),
                )
            }

            state.formError?.let { message ->
                Surface(shape = RoundedCornerShape(12.dp), color = FcColors.DangerSoft) {
                    Text(
                        message,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp),
                        color = FcColors.Danger,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }

            PrimaryButton(
                text = if (state.loading && !state.queryLoading) "Подбираем рецепт…" else "Подобрать рецепт",
                loading = state.loading && !state.queryLoading,
                enabled = !state.loading && !state.variantLoading,
                onClick = viewModel::submit,
            )

            Row(
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                Icon(
                    Icons.Rounded.ShoppingBasket,
                    contentDescription = null,
                    tint = FcColors.Muted,
                    modifier = Modifier.padding(top = 1.dp).size(15.dp),
                )
                Text(pantryNote, style = MaterialTheme.typography.bodySmall, color = FcColors.Muted)
            }
        }
    }
}

@Composable
private fun fcTextFieldColors(): TextFieldColors = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = FcColors.Accent,
    unfocusedBorderColor = FcColors.LineStrong,
    focusedContainerColor = Color(0xFFFFFEFB),
    unfocusedContainerColor = Color(0xFFFFFEFB),
    cursorColor = FcColors.Accent,
    focusedTextColor = FcColors.Ink,
    unfocusedTextColor = FcColors.Ink,
    focusedPlaceholderColor = FcColors.Placeholder,
    unfocusedPlaceholderColor = FcColors.Placeholder,
)

@Composable
private fun AddSquareButton(enabled: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(width = 56.dp, height = 56.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(if (enabled) FcColors.Accent else FcColors.Line)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            Icons.Rounded.Add,
            contentDescription = "Добавить продукт",
            tint = if (enabled) Color.White else FcColors.Muted,
            modifier = Modifier.size(24.dp),
        )
    }
}

@Composable
private fun SelectedChip(name: String, onRemove: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(50),
        color = FcColors.AccentSoft,
        border = BorderStroke(1.dp, FcColors.ChipBorder),
    ) {
        Row(
            modifier = Modifier.padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Text(
                name,
                color = FcColors.ChipText,
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Box(
                modifier = Modifier
                    .size(22.dp)
                    .clip(CircleShape)
                    .background(Color(0x1A6C2F15))
                    .clickable(role = Role.Button, onClick = onRemove),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Rounded.Close,
                    contentDescription = "Убрать $name",
                    tint = FcColors.ChipText,
                    modifier = Modifier.size(13.dp),
                )
            }
        }
    }
}

@Composable
private fun SuggestionChip(text: String, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(50),
        color = Color.Transparent,
        border = BorderStroke(1.dp, FcColors.LineStrong),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Icon(
                Icons.Rounded.Add,
                contentDescription = null,
                tint = FcColors.Muted,
                modifier = Modifier.size(12.dp),
            )
            Text(text, color = FcColors.InkSoft, fontSize = 13.sp, lineHeight = 17.sp, maxLines = 1)
        }
    }
}

@Composable
private fun TimeChip(
    text: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        modifier = modifier,
        shape = RoundedCornerShape(12.dp),
        color = if (selected) FcColors.AccentSoft else FcColors.CreamDeep,
        border = BorderStroke(1.dp, if (selected) FcColors.Accent else FcColors.Line),
    ) {
        Box(Modifier.padding(vertical = 9.dp), contentAlignment = Alignment.Center) {
            Text(
                text,
                color = if (selected) FcColors.AccentDeep else FcColors.InkSoft,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun ServingsStepper(servings: Int, min: Int, max: Int, onChange: (Int) -> Unit) {
    Surface(
        shape = RoundedCornerShape(13.dp),
        color = FcColors.CreamDeep,
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Row(
            modifier = Modifier.padding(3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            StepperButton(
                icon = Icons.Rounded.Remove,
                description = "Уменьшить число порций",
                enabled = servings > min,
                onClick = { onChange(-1) },
            )
            Text(
                "$servings",
                modifier = Modifier.width(30.dp),
                textAlign = TextAlign.Center,
                color = FcColors.Ink,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
            )
            StepperButton(
                icon = Icons.Rounded.Add,
                description = "Увеличить число порций",
                enabled = servings < max,
                onClick = { onChange(1) },
            )
        }
    }
}

@Composable
private fun StepperButton(icon: ImageVector, description: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(34.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (enabled) FcColors.Card else FcColors.CreamDeep)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            icon,
            contentDescription = description,
            tint = if (enabled) FcColors.InkSoft else FcColors.Muted.copy(alpha = 0.45f),
            modifier = Modifier.size(18.dp),
        )
    }
}

@Composable
private fun PrimaryButton(text: String, loading: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val gradient = Brush.horizontalGradient(
        listOf(Color(0xFFD16B3D), Color(0xFFBB5127), Color(0xFFA4441E)),
    )
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(52.dp)
            .alpha(if (enabled || loading) 1f else 0.55f)
            .clip(RoundedCornerShape(15.dp))
            .background(gradient)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            if (loading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(17.dp),
                    color = Color.White,
                    strokeWidth = 2.dp,
                )
            } else {
                Icon(
                    Icons.Rounded.AutoAwesome,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(18.dp),
                )
            }
            Text(
                text,
                color = Color(0xFFFFF9F1),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
            )
            if (!loading) {
                Icon(
                    Icons.AutoMirrored.Rounded.ArrowForward,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}

@Composable
private fun SecondaryButton(
    text: String,
    loading: Boolean,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
        shape = RoundedCornerShape(13.dp),
        color = Color(0xFFFFFAF1),
        border = BorderStroke(1.dp, FcColors.LineStrong),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            if (loading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(15.dp),
                    color = FcColors.InkSoft,
                    strokeWidth = 2.dp,
                )
            } else {
                Icon(
                    Icons.Rounded.Refresh,
                    contentDescription = null,
                    tint = FcColors.InkSoft,
                    modifier = Modifier.size(16.dp),
                )
            }
            Spacer(Modifier.width(7.dp))
            Text(text, color = FcColors.Ink, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
private fun ResultSection(state: UiState, viewModel: AppViewModel) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        state.error?.let { message ->
            ErrorAlert(message = message, onDismiss = viewModel::dismissError)
        }
        when {
            state.loading -> LoadingCard()
            state.recipe != null -> RecipeCard(
                recipe = state.recipe,
                originHistory = state.originHistory,
                variantLoading = state.variantLoading,
                onVariant = viewModel::variant,
            )
            else -> EmptyHintCard()
        }
    }
}

@Composable
private fun ErrorAlert(message: String, onDismiss: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(15.dp),
        color = FcColors.DangerSoft,
        border = BorderStroke(1.dp, FcColors.DangerBorder),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 13.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                Icons.Rounded.ErrorOutline,
                contentDescription = null,
                tint = FcColors.Danger,
                modifier = Modifier.padding(top = 1.dp).size(18.dp),
            )
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("Не получилось. ") }
                    append(message)
                },
                modifier = Modifier.weight(1f),
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
                color = FcColors.DangerInk,
            )
            Box(
                modifier = Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(Color(0x14A43A2B))
                    .clickable(role = Role.Button, onClick = onDismiss),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Rounded.Close,
                    contentDescription = "Закрыть сообщение",
                    tint = FcColors.DangerInk,
                    modifier = Modifier.size(14.dp),
                )
            }
        }
    }
}

@Composable
private fun SourceBadge(source: String) {
    val isCatalog = source == "catalog"
    val background = if (isCatalog) FcColors.GreenSoft else FcColors.VioletSoft
    val foreground = if (isCatalog) FcColors.Green else FcColors.Violet
    Surface(shape = RoundedCornerShape(50), color = background) {
        Row(
            modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Icon(
                if (isCatalog) Icons.AutoMirrored.Rounded.MenuBook else Icons.Rounded.AutoAwesome,
                contentDescription = null,
                tint = foreground,
                modifier = Modifier.size(14.dp),
            )
            Text(
                if (isCatalog) "Из каталога" else "Придумано AI",
                color = foreground,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                lineHeight = 15.sp,
            )
        }
    }
}

@Composable
private fun SourceBadgeMini(source: String) {
    val isCatalog = source == "catalog"
    val background = if (isCatalog) FcColors.GreenSoft else FcColors.VioletSoft
    val foreground = if (isCatalog) FcColors.Green else FcColors.Violet
    Surface(shape = RoundedCornerShape(50), color = background) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Icon(
                if (isCatalog) Icons.AutoMirrored.Rounded.MenuBook else Icons.Rounded.AutoAwesome,
                contentDescription = null,
                tint = foreground,
                modifier = Modifier.size(11.dp),
            )
            Text(
                if (isCatalog) "Каталог" else "AI",
                color = foreground,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                lineHeight = 13.sp,
            )
        }
    }
}

@Composable
private fun SubtleBadge(text: String, muted: Boolean = false) {
    Surface(
        shape = RoundedCornerShape(50),
        color = if (muted) Color(0xFFF1ECE3) else Color(0xFFF8ECDF),
    ) {
        Text(
            text,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
            color = if (muted) FcColors.Muted else FcColors.ChipText,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.SemiBold,
            lineHeight = 14.sp,
        )
    }
}

@Composable
private fun FactChip(icon: ImageVector, text: String) {
    Surface(
        shape = RoundedCornerShape(50),
        color = FcColors.CardSoft,
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Icon(icon, contentDescription = null, tint = FcColors.Accent, modifier = Modifier.size(15.dp))
            Text(
                text,
                color = FcColors.InkSoft,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                lineHeight = 15.sp,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun LoadingCard() {
    val transition = rememberInfiniteTransition(label = "loading")
    val alpha by transition.animateFloat(
        initialValue = 0.45f,
        targetValue = 0.95f,
        animationSpec = infiniteRepeatable(animation = tween(750), repeatMode = RepeatMode.Reverse),
        label = "pulse",
    )
    val skeleton = FcColors.Line.copy(alpha = alpha * 0.8f)

    Surface(
        shape = RoundedCornerShape(24.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, FcColors.Line),
        shadowElevation = 3.dp,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Surface(shape = RoundedCornerShape(15.dp), color = FcColors.AccentSoft) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(24.dp),
                        color = FcColors.Accent,
                        strokeWidth = 3.dp,
                    )
                    Column {
                        Text(
                            "Смотрим каталог и спрашиваем AI…",
                            style = MaterialTheme.typography.labelLarge,
                            color = FcColors.ChipText,
                        )
                        Text(
                            "Проверяем каталог и подбираем вариант под ваши продукты.",
                            style = MaterialTheme.typography.bodySmall,
                            color = FcColors.ChipText.copy(alpha = 0.82f),
                        )
                    }
                }
            }
            Box(Modifier.width(130.dp).height(26.dp).clip(RoundedCornerShape(50)).background(skeleton))
            Box(Modifier.fillMaxWidth(0.7f).height(30.dp).clip(RoundedCornerShape(8.dp)).background(skeleton))
            Box(Modifier.fillMaxWidth().height(12.dp).clip(RoundedCornerShape(6.dp)).background(skeleton))
            Box(Modifier.fillMaxWidth(0.55f).height(12.dp).clip(RoundedCornerShape(6.dp)).background(skeleton))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                repeat(2) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(Modifier.fillMaxWidth(0.6f).height(16.dp).clip(RoundedCornerShape(6.dp)).background(skeleton))
                        repeat(3) {
                            Box(Modifier.fillMaxWidth().height(11.dp).clip(RoundedCornerShape(6.dp)).background(skeleton))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyHintCard() {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(24.dp),
        color = FcColors.Card.copy(alpha = 0.65f),
        border = BorderStroke(1.dp, FcColors.LineStrong),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier.size(58.dp).clip(RoundedCornerShape(19.dp)).background(FcColors.AccentSoft),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Rounded.AutoAwesome,
                    contentDescription = null,
                    tint = FcColors.Accent,
                    modifier = Modifier.size(28.dp),
                )
            }
            Text("Здесь появится ваш рецепт", style = MaterialTheme.typography.headlineSmall, color = FcColors.Ink, textAlign = TextAlign.Center)
            Text(
                "Отметьте продукты, выберите время — и мы найдём рецепт в открытом каталоге или придумаем новый.",
                style = MaterialTheme.typography.bodyMedium,
                color = FcColors.InkSoft,
                textAlign = TextAlign.Center,
            )
            FlowRow(
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                listOf("1 · Что есть дома", "2 · Время и порции", "3 · Готовим!").forEach { step ->
                    Surface(
                        shape = RoundedCornerShape(50),
                        color = FcColors.Card,
                        border = BorderStroke(1.dp, FcColors.Line),
                    ) {
                        Text(
                            step,
                            modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.5.sp),
                            color = FcColors.InkSoft,
                        )
                    }
                }
            }
        }
    }
}

private enum class IngredientKind { Have, Missing }

@Composable
private fun RecipeCard(
    recipe: Recipe,
    originHistory: Boolean,
    variantLoading: Boolean,
    onVariant: () -> Unit,
) {
    val have = recipe.ingredients.filter { it.have }
    val missing = recipe.ingredients.filter { !it.have }
    val uriHandler = LocalUriHandler.current

    Surface(
        shape = RoundedCornerShape(24.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, FcColors.Line),
        shadowElevation = 3.dp,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                SourceBadge(recipe.source)
                if (recipe.source == "catalog" && recipe.meta.aiUsed) {
                    SubtleBadge("выбрал AI")
                }
                if (recipe.source == "catalog" && !recipe.meta.aiUsed) {
                    SubtleBadge("AI недоступен · лучшее совпадение", muted = true)
                }
                if (originHistory) {
                    SubtleBadge("из истории", muted = true)
                }
                FactChip(Icons.Rounded.Timer, "${recipe.timeMinutes} мин")
                FactChip(Icons.Rounded.People, "${recipe.servings} ${portionsWord(recipe.servings)}")
            }

            Text(recipe.title, style = MaterialTheme.typography.headlineMedium, color = FcColors.Ink)

            recipe.description?.takeIf { it.isNotBlank() }?.let { description ->
                Text(description, style = MaterialTheme.typography.bodyLarge, color = FcColors.InkSoft)
            }

            ReasonBlock(recipe.reason)

            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                Text("Ингредиенты", style = MaterialTheme.typography.titleLarge, color = FcColors.Ink)
                Text(
                    "на ${recipe.servings} ${portionsWord(recipe.servings)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = FcColors.Muted,
                    modifier = Modifier.padding(bottom = 2.dp),
                )
            }
            if (have.isNotEmpty()) IngredientGroup("Есть у вас", IngredientKind.Have, have)
            if (missing.isNotEmpty()) IngredientGroup("Докупить", IngredientKind.Missing, missing)

            HorizontalDivider(color = FcColors.Line, thickness = 1.dp)

            Text("Как готовить", style = MaterialTheme.typography.titleLarge, color = FcColors.Ink)
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                recipe.steps.forEachIndexed { index, step ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
                        Box(
                            modifier = Modifier.size(27.dp).clip(CircleShape).background(FcColors.AccentSoft),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                "${index + 1}",
                                color = FcColors.AccentDeep,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                        Text(
                            step,
                            modifier = Modifier.weight(1f).padding(top = 2.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            color = FcColors.InkSoft,
                        )
                    }
                }
            }

            recipe.kbjuPerServing?.let { kbju -> KbjuBlock(kbju) }
            recipe.tip?.takeIf { it.isNotBlank() }?.let { tip -> TipBlock(tip) }

            HorizontalDivider(color = FcColors.Line, thickness = 1.dp)

            val catalog = recipe.catalog
            if (catalog != null) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { runCatching { uriHandler.openUri(catalog.sourceUrl) } }
                        .padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(Icons.AutoMirrored.Rounded.MenuBook, contentDescription = null, tint = FcColors.Muted, modifier = Modifier.size(15.dp))
                    Text(
                        buildAnnotatedString {
                            append("Источник: ")
                            withStyle(SpanStyle(color = FcColors.AccentDeep, fontWeight = FontWeight.SemiBold)) {
                                append(catalog.sourceName)
                            }
                            append(" · ${catalog.license}")
                            catalog.revision?.let { append(" · рев. $it") }
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = FcColors.Muted,
                    )
                    Icon(Icons.AutoMirrored.Rounded.OpenInNew, contentDescription = "Открыть источник", tint = FcColors.Muted, modifier = Modifier.size(13.dp))
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Rounded.AutoAwesome, contentDescription = null, tint = FcColors.Muted, modifier = Modifier.size(15.dp))
                    Text(
                        "Сгенерировано моделью ${recipe.meta.model ?: "AI"} · промпт ${recipe.meta.promptVersion ?: "—"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = FcColors.Muted,
                    )
                }
            }

            if (!originHistory) {
                SecondaryButton(
                    text = if (variantLoading) "Придумываем ещё…" else "Ещё вариант",
                    loading = variantLoading,
                    enabled = !variantLoading,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = onVariant,
                )
            }

            HorizontalDivider(color = FcColors.Line.copy(alpha = 0.7f), thickness = 0.8.dp)

            Text(
                "запрос ${recipe.meta.requestId} · клиент ${recipe.meta.client} · ${recipe.meta.latencyMs} мс · hash ${recipe.meta.inputHash.take(10)}",
                style = MaterialTheme.typography.labelSmall.copy(
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.sp,
                    lineHeight = 14.sp,
                ),
                color = FcColors.Muted.copy(alpha = 0.85f),
            )
        }
    }
}

@Composable
private fun ReasonBlock(reason: String) {
    Surface(shape = RoundedCornerShape(13.dp), color = Color(0xFFF7F0E3)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 11.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Icon(
                Icons.Rounded.AutoAwesome,
                contentDescription = null,
                tint = FcColors.Accent,
                modifier = Modifier.padding(top = 2.dp).size(16.dp),
            )
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = FcColors.Ink)) {
                        append("Почему этот рецепт: ")
                    }
                    append(reason)
                },
                style = MaterialTheme.typography.bodyMedium,
                color = FcColors.InkSoft,
            )
        }
    }
}

@Composable
private fun IngredientGroup(title: String, kind: IngredientKind, items: List<RecipeIngredient>) {
    val color = if (kind == IngredientKind.Have) FcColors.Green else FcColors.Amber
    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Row(
            modifier = Modifier.padding(bottom = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Icon(
                if (kind == IngredientKind.Have) Icons.Rounded.Check else Icons.Rounded.ShoppingBasket,
                contentDescription = null,
                tint = color,
                modifier = Modifier.size(13.dp),
            )
            Text(
                title.uppercase(),
                style = MaterialTheme.typography.labelSmall.copy(
                    letterSpacing = 0.8.sp,
                    fontWeight = FontWeight.Bold,
                ),
                color = color,
            )
        }
        items.forEachIndexed { index, ingredient ->
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    buildAnnotatedString {
                        append(capitalizeRu(ingredient.name))
                        if (ingredient.pantry) {
                            append("  ")
                            withStyle(
                                SpanStyle(
                                    color = FcColors.Muted,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                ),
                            ) { append("базовое") }
                        }
                    },
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.bodyMedium,
                    color = FcColors.Ink,
                )
                Text(
                    ingredient.amount,
                    style = MaterialTheme.typography.bodySmall.copy(
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp,
                    ),
                    color = FcColors.InkSoft,
                    textAlign = TextAlign.End,
                )
            }
            if (index < items.lastIndex) {
                HorizontalDivider(color = FcColors.Line.copy(alpha = 0.8f), thickness = 0.8.dp)
            }
        }
    }
}

@Composable
private fun KbjuBlock(kbju: Kbju) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = FcColors.CardSoft,
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                "ПРИМЕРНО НА ПОРЦИЮ",
                style = MaterialTheme.typography.labelSmall.copy(
                    letterSpacing = 0.8.sp,
                    fontWeight = FontWeight.Bold,
                ),
                color = FcColors.Muted,
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(22.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                KbjuMetric("${kbju.kcal.roundToInt()}", "ккал")
                KbjuMetric("${kbju.protein.roundToInt()} г", "белки")
                KbjuMetric("${kbju.fat.roundToInt()} г", "жиры")
                KbjuMetric("${kbju.carbs.roundToInt()} г", "углеводы")
            }
        }
    }
}

@Composable
private fun KbjuMetric(value: String, label: String) {
    Column {
        Text(
            value,
            style = MaterialTheme.typography.titleMedium.copy(fontSize = 19.sp),
            color = FcColors.Ink,
        )
        Text(label, style = MaterialTheme.typography.labelSmall, color = FcColors.Muted)
    }
}

@Composable
private fun TipBlock(tip: String) {
    Surface(shape = RoundedCornerShape(13.dp), color = FcColors.AmberSoft) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("Совет: ") }
                append(tip)
            },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 11.dp),
            style = MaterialTheme.typography.bodyMedium,
            color = FcColors.AmberInk,
        )
    }
}

@Composable
private fun HistoryTab(
    state: UiState,
    onRefresh: () -> Unit,
    onDismissError: () -> Unit,
    onOpen: (Recipe) -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().statusBarsPadding(),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 14.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "history-header") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        "История подборов",
                        style = MaterialTheme.typography.headlineMedium,
                        color = FcColors.Ink,
                    )
                    Text(
                        "Общая для веба и телефона · ${state.historyTotal} ${recordsWord(state.historyTotal)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = FcColors.Muted,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                }
                Surface(
                    onClick = onRefresh,
                    enabled = !state.historyLoading,
                    shape = RoundedCornerShape(13.dp),
                    color = Color.Transparent,
                    border = BorderStroke(1.dp, FcColors.Line),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            Icons.Rounded.Refresh,
                            contentDescription = null,
                            tint = FcColors.InkSoft,
                            modifier = Modifier.size(16.dp),
                        )
                        Text(
                            "Обновить",
                            style = MaterialTheme.typography.labelMedium,
                            color = FcColors.InkSoft,
                        )
                    }
                }
            }
        }

        state.error?.let { message ->
            item(key = "history-error") {
                ErrorAlert(message = message, onDismiss = onDismissError)
            }
        }

        if (state.history.isEmpty()) {
            item(key = "history-empty") {
                if (state.historyLoading || !state.historyLoaded) {
                    Box(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 40.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(color = FcColors.Accent, strokeWidth = 3.dp)
                    }
                } else {
                    EmptyHistoryCard()
                }
            }
        } else {
            items(state.history, key = { it.id }) { recipe ->
                HistoryCard(
                    recipe = recipe,
                    active = state.activeHistoryId == recipe.id,
                    onClick = { onOpen(recipe) },
                )
            }
        }
    }
}

@Composable
private fun EmptyHistoryCard() {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        color = FcColors.Card.copy(alpha = 0.65f),
        border = BorderStroke(1.dp, FcColors.Line),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                Icons.Rounded.History,
                contentDescription = null,
                tint = FcColors.Muted,
                modifier = Modifier.size(30.dp),
            )
            Text("Пока пусто", style = MaterialTheme.typography.titleLarge, color = FcColors.Ink)
            Text(
                "Первый подобранный рецепт появится здесь и будет виден на всех устройствах.",
                style = MaterialTheme.typography.bodyMedium,
                color = FcColors.InkSoft,
                textAlign = TextAlign.Center,
            )
        }
    }
}

@Composable
private fun HistoryCard(recipe: Recipe, active: Boolean, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = FcColors.Card,
        border = BorderStroke(1.dp, if (active) FcColors.Accent else FcColors.Line),
        shadowElevation = if (active) 2.dp else 0.dp,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SourceBadgeMini(recipe.source)
                Text(
                    formatDateTime(recipe.meta.createdAt),
                    style = MaterialTheme.typography.labelSmall,
                    color = FcColors.Muted,
                )
            }
            Text(
                recipe.title,
                style = MaterialTheme.typography.titleMedium,
                color = FcColors.Ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                "${recipe.timeMinutes} мин · ${recipe.servings} ${portionsWord(recipe.servings)} · ${clientLabel(recipe.meta.client)}",
                style = MaterialTheme.typography.bodySmall,
                color = FcColors.Muted,
            )
        }
    }
}

@Composable
private fun Footer(version: String, catalogVersion: String?) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            "fridge-chef · веб, Android и API в одном монорепо",
            style = MaterialTheme.typography.labelSmall,
            color = FcColors.Muted,
            textAlign = TextAlign.Center,
        )
        Text(
            "сборка $version" + (catalogVersion?.let { " · каталог $it" } ?: ""),
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.5.sp),
            color = FcColors.Muted.copy(alpha = 0.8f),
            textAlign = TextAlign.Center,
        )
    }
}
