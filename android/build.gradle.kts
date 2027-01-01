plugins {
    id("com.android.application") version "9.1.0"
}

android {
    namespace = "io.github.wanliyunyan.stock"
    compileSdk = 36
    defaultConfig {
        applicationId = "io.github.wanliyunyan.stock"
        minSdk = 34
        targetSdk = 36
        versionCode = 2
        versionName = "1.1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
