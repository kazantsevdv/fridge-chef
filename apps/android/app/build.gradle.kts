import org.gradle.api.tasks.testing.Test

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// Адрес API фиксируется в BuildConfig на этапе сборки.
// По умолчанию — локальный API для эмулятора Android (10.0.2.2 = localhost компьютера).
// Для CI/продакшена передаётся через -Pfridge.apiBaseUrl=https://.../api/v1 или FRIDGE_API_BASE_URL.
val apiBaseUrl: String =
    (providers.gradleProperty("fridge.apiBaseUrl").orNull
        ?: System.getenv("FRIDGE_API_BASE_URL")
        ?: "http://10.0.2.2:8080/api/v1")
        .trim()
        .trimEnd('/')

android {
    namespace = "ru.kazantsevdv.fridgechef"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        applicationId = "ru.kazantsevdv.fridgechef"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("String", "API_BASE_URL", "\"$apiBaseUrl\"")
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    debugImplementation(libs.androidx.compose.ui.tooling)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    testImplementation(libs.junit)
}

// Общие фикстуры контракта из packages/contracts/fixtures — один источник правды для веба, API и Android.
val copyContractFixtures = tasks.register<Copy>("copyContractFixtures") {
    from(rootProject.file("../../packages/contracts/fixtures"))
    into(layout.buildDirectory.dir("contract-fixtures"))
}

tasks.withType<Test>().configureEach {
    dependsOn(copyContractFixtures)
    systemProperty(
        "contracts.fixtures.dir",
        layout.buildDirectory.dir("contract-fixtures").get().asFile.absolutePath,
    )
}
