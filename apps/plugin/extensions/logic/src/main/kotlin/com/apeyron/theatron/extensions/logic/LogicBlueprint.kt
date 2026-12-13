package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/** Shared control flow and typed values; Flow supplies the contract, not node dispatch. */
class LogicBlueprint : ExtensionBlueprint {
    override val runtimeClass = LogicRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:logic", "7.4.1", target) {
        module("theatron:flow", FlowExtensionContract.VERSION)
        entry("theatron:logic.called", "event", "When called by a module", "theatron:flow") {
            scopes("player", "server")
            port("out", "output", label = "Run the actions")
        }
        entry("theatron:logic.integer-decimal", "value", "Integer as decimal", "theatron:flow") {
            scopes("player", "server")
            consumes("theatron:logic.integer", "integer")
            port("value", "input", "value", "integer", context = "theatron:logic.integer", label = "Integer")
            port("result", "output", "value", "decimal", label = "Decimal")
        }
        comparisons()
        binary64Entries()
        chance()
        integerSampling()
        binary64Sampling()
        repetitions()
        entry("theatron:logic.boolean", "condition", "True or false", "theatron:flow") {
            scopes("player", "server")
            boolean("value", "Value", default = true)
            result()
        }
        entry("theatron:logic.not", "condition", "Invert a condition", "theatron:flow") {
            scopes("player", "server")
            condition("value", "Condition to invert")
            result()
        }
        entry("theatron:logic.all", "condition", "Both conditions", "theatron:flow") {
            scopes("player", "server")
            condition("left", "First condition"); condition("right", "Second condition")
            result()
        }
        entry("theatron:logic.any", "condition", "Either condition", "theatron:flow") {
            scopes("player", "server")
            condition("left", "First condition"); condition("right", "Second condition")
            result()
        }
        entry("theatron:logic.branch", "action", "Choose a path", "theatron:flow") {
            scopes("player", "server")
            effect("none")
            condition("value", "Condition to check")
            port("in", "input", label = "Choose the next step")
            port("yes", "output", label = "Condition met")
            port("no", "output", label = "Condition not met")
        }
    }
}

private fun EntryBuilder.condition(port: String, label: String) {
    consumes("theatron:logic.$port", "boolean")
    port(port, "input", "condition", "boolean", context = "theatron:logic.$port", label = label)
}
private fun EntryBuilder.result() = port("result", "output", "condition", "boolean", label = "Result")
