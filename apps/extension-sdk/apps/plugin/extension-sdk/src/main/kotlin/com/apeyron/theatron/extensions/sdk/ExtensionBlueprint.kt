package com.apeyron.theatron.extensions.sdk

import com.google.gson.JsonObject

/** Build-time blueprint only. Gameplay registration is a separate host lifecycle contract. */
interface ExtensionBlueprint {
    val runtimeClass: String
    fun describe(target: String): JsonObject
}
