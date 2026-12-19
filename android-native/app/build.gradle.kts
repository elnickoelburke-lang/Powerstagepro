plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.powerstage.pro.nativehost"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.powerstage.pro.nativehost"
        minSdk = 26
        targetSdk = 35
        versionCode = 2
        versionName = "2.0.0"

        // Default hosted PowerStage Pro URL (can be overridden via -PPOWERSTAGE_APP_URL=...)
        val appUrl = (project.findProperty("POWERSTAGE_APP_URL") as String?)
            ?: "https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app"
        buildConfigField("String", "POWERSTAGE_APP_URL", "\"$appUrl\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
