package com.apeyron.theatron.extensions.story

import com.apeyron.theatron.api.story.StoryWriteContract
import com.apeyron.theatron.api.story.StoryExtensionContract
import com.apeyron.theatron.api.story.StoryValues.ValueType
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension
import java.util.Locale

/** Purposeful typed selectors over a common, versioned module read contract. */
class StoryBlueprint : ExtensionBlueprint {
    override val runtimeClass = StoryRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:story", "7.0.1", target) {
        module(StoryExtensionContract.CAPABILITY.id(), StoryExtensionContract.VERSION)
        module(StoryWriteContract.CAPABILITY.id(), StoryWriteContract.VERSION)
        module(com.apeyron.theatron.api.story.StoryExternalContract.CAPABILITY.id(), com.apeyron.theatron.api.story.StoryExternalContract.VERSION)
        for ((type, label) in listOf("boolean" to "External Boolean", "integer" to "External Integer", "decimal" to "External Decimal")) {
            entry("theatron:story.external-$type", if (type == "boolean") "condition" else "value",
                label, com.apeyron.theatron.api.story.StoryExternalContract.CAPABILITY.id()) {
                scopes("player", "server")
                reference("binding", "External Value", "theatron:external.$type")
                port("result", "output", if (type == "boolean") "condition" else "value", type, label = "Current value")
            }
        }
        for ((type, label) in listOf(
            ValueType.BOOLEAN to "Boolean variable", ValueType.INTEGER to "Integer variable",
            ValueType.DECIMAL to "Decimal variable", ValueType.ENUM to "Enum variable")) {
            val name = type.name.lowercase(Locale.ROOT)
            entry("theatron:story.$name", if (type == ValueType.BOOLEAN) "condition" else "value",
                label, StoryExtensionContract.CAPABILITY.id()) {
                scopes("player", "server")
                reference("variable", "Variable", StoryExtensionContract.variableKind(type))
                port("result", "output", if (type == ValueType.BOOLEAN) "condition" else "value", if (type == ValueType.ENUM) "string" else name, label = "Current value")
            }
        }
        for ((type, operation, label) in listOf(
            Triple(ValueType.BOOLEAN, "set", "Set a Boolean variable"),
            Triple(ValueType.INTEGER, "set", "Set an Integer variable"),
            Triple(ValueType.INTEGER, "add", "Add to an Integer variable"),
            Triple(ValueType.DECIMAL, "set", "Set a Decimal variable"),
            Triple(ValueType.DECIMAL, "add", "Add to a Decimal variable"),
            Triple(ValueType.ENUM, "set", "Set an Enum variable"))) {
            val name = type.name.lowercase(Locale.ROOT)
            entry("theatron:story.$name-$operation", "action", label, StoryWriteContract.CAPABILITY.id()) {
                scopes("player", "server")
                effect("at-most-once")
                reference("variable", "Variable", StoryExtensionContract.variableKind(type))
                if (type == ValueType.BOOLEAN) {
                    boolean("value", "New value", required = false)
                    consumes("theatron:story.operand", "boolean")
                    port("value", "input", "condition", "boolean", context = "theatron:story.operand", literalField = "value", label = "New value")
                }
                else {
                    val label = if (operation == "add") "Amount to add" else "New value"
                    val wireType = if (type == ValueType.ENUM) "string" else name
                    when (type) {
                        ValueType.INTEGER -> integer("value", label, required = false)
                        ValueType.DECIMAL -> decimal("value", label, required = false)
                        else -> text("value", label, required = false)
                    }
                    consumes("theatron:story.operand", wireType)
                    port("value", "input", "value", wireType, context = "theatron:story.operand",
                        literalField = "value", label = if (operation == "add") "Amount to add" else "New value")
                }
                port("in", "input", label = "Change the variable")
                port("out", "output", label = "Value saved")
            }
        }
    }
}
