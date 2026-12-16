import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// APP_SECRET 只从 gitignored 的 local.properties（或环境变量）注入 BuildConfig，不进仓库
val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
val appSecret: String = (
    localProps.getProperty("APP_SECRET")
        ?: System.getenv("VINYLLA_APP_SECRET")
        ?: ""
    ).trim()
// 构建期诊断（不打印值）：空值=真机所有 /api/* 会被服务端 1002 UNAUTHORIZED 拒绝
if (appSecret.isBlank()) {
    logger.warn("[vinylla] WARN: APP_SECRET 未注入（local.properties 的 APP_SECRET 为空）→ 真机请求会 1002")
} else {
    logger.lifecycle("[vinylla] APP_SECRET 已注入 len=${appSecret.length}")
}

android {
    namespace = "com.vinylla.tv.web"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.vinylla.tv.web"
        minSdk = 21
        targetSdk = 34
        versionCode = 22
        versionName = "0.1.21"
        buildConfigField("String", "APP_SECRET", "\"$appSecret\"")
        // 默认服务端地址（用户明确要求烧进客户端）：不是密钥，可写死；APP_SECRET 才是要保密的
        buildConfigField("String", "DEFAULT_SERVER", "\"http://192.168.31.56:18090\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        getByName("debug") { isMinifyEnabled = false }
        getByName("release") { isMinifyEnabled = false }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.media3:media3-exoplayer:1.4.1")
    implementation("androidx.media3:media3-session:1.4.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.zxing:core:3.5.3")
}
