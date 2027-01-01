plugins {
    id("com.android.application") version "9.1.0"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.10"
}

val bundlePools by tasks.registering(Sync::class) {
    from("../data") { include("??????.json", "active-etf.json") }
    into(layout.buildDirectory.dir("poolAssets"))
}

android {
    namespace = "io.github.wanliyunyan.stock"
    compileSdk = 36
    defaultConfig {
        applicationId = "io.github.wanliyunyan.stock"
        minSdk = 34
        targetSdk = 36
        versionCode = 4
        versionName = "2.1"
    }
    buildFeatures { compose = true }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    sourceSets["main"].assets.srcDir("build/poolAssets")
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("net.sourceforge.jexcelapi:jxl:2.6.12") { isTransitive = false }
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.compose.material3:material3:1.4.0")
    implementation("androidx.compose.foundation:foundation:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
tasks.named("preBuild") { dependsOn(bundlePools) }
