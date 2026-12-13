package com.apeyron.theatron.extensions.text

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/** Plain text composition uses the same typed inputs as effectful entries. */
class TextBlueprint : ExtensionBlueprint {
    override val runtimeClass = TextRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:text", "6.0.1", target) {
        module("theatron:flow", FlowExtensionContract.VERSION)
        for ((type, label) in listOf("boolean" to "Boolean as text", "integer" to "Integer as text", "decimal" to "Decimal as text")) {
            entry("theatron:text.$type", "value", label, "theatron:flow") {
                scopes("player", "server")
                consumes("theatron:text.scalar", type)
                port("value", "input", if (type == "boolean") "condition" else "value", type, context = "theatron:text.scalar", label = "Value")
                result()
            }
        }
        entry("theatron:text.parse-decimal", "value", "Text as decimal", "theatron:flow") {
            scopes("player", "server")
            consumes("theatron:text.number", "string")
            port("value", "input", "value", "string", context = "theatron:text.number", label = "Number text")
            port("result", "output", "value", "decimal", label = "Decimal")
        }
        entry("theatron:text.literal", "value", "Text", "theatron:flow") {
            scopes("player", "server")
            text("text", "Text", maxLength = 4096)
            result()
        }
        entry("theatron:text.combine", "value", "Combine text", "theatron:flow") {
            scopes("player", "server")
            input("first", "First text")
            input("second", "Then append")
            result()
        }
    }
}

private fun EntryBuilder.input(key: String, label: String) {
    text(key, label, maxLength = 4096, required = false)
    consumes("theatron:text.$key", "string")
    port(key, "input", "value", "string", context = "theatron:text.$key", label = label, literalField = key)
}
private fun EntryBuilder.result() = port("result", "output", "value", "string", label = "Text result")
