package com.apeyron.theatron.extensions.example

import com.apeyron.theatron.api.flow.FlowInvocationContract
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension
import com.google.gson.JsonObject

/** An independently built example, excluded from the production module inventory. */
class WelcomeBlueprint : ExtensionBlueprint {
    override val runtimeClass = WelcomeRuntime::class.java.name
    override fun describe(target: String): JsonObject = extension("example:welcome", "3.0.0", target) {
        module("theatron:flow", "1.0.0")
        module("theatron:audience", "1.0.0")
        entry("example:arrival", "event", "Player arrives", "theatron:flow") {
            port("out", "output"); produces("example:player_name", "string")
        }
        entry("example:named_player", "condition", "Player has a name", "theatron:flow") {
            consumes("example:player_name", "string"); port("result", "output", "condition", "boolean")
        }
        entry("example:branch", "action", "Continue if true", "theatron:flow") {
            consumes("example:allowed", "boolean")
            port("condition", "input", "condition", "boolean", context = "example:allowed", label = "Only continue when")
            port("in", "input", label = "Check the condition")
            port("yes", "output", label = "Condition met")
            port("no", "output", label = "Condition not met")
        }
        entry("example:welcome_text", "value", "Personal welcome", "theatron:flow") {
            consumes("example:player_name", "string"); produces("example:welcome_text", "string")
            port("result", "output", "value", "string", context = "example:welcome_text")
        }
        entry("example:message", "action", "Welcome message", "theatron:flow") {
            consumes("example:welcome_text", "string")
            port("text", "input", "value", "string", context = "example:welcome_text")
            port("in", "input", label = "Show welcome"); port("out", "output", label = "Welcome shown"); port("error", "output", label = "Welcome failed")
        }
        entry("example:display", "behavior", "Welcome display", "theatron:audience") {
            text("message", "Display text", default = "Your adventure begins")
            port("in", "input"); port("finished", "output")
        }
    }
    fun javaHostCapabilityId(): String = FlowInvocationContract.CAPABILITY.id()
}
