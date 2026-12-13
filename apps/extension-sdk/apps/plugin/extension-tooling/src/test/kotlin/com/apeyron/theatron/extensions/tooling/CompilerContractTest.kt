package com.apeyron.theatron.extensions.tooling

import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path

class InvalidBlueprint : ExtensionBlueprint {
    override val runtimeClass = "invalid.Runtime"
    override fun describe(target: String) = JsonObject().apply { addProperty("executableScript", "invalid") }
}

class GreetingRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) { entries.value("acme:greeting") { EntryValue.StringValue("Hello") } }
}

class GreetingBlueprint : ExtensionBlueprint {
    override val runtimeClass: String = GreetingRuntime::class.java.name
    override fun describe(target: String) = extension("acme:greeter", "1.0.0", target) {
        module("theatron:flow", "1.0.0")
        entry("acme:greeting", "value", "Greeting", "theatron:flow") {
            produces("acme:greeting", "string")
            port("result", "output", "value", "string", context = "acme:greeting")
        }
    }
}

class CompilerContractTest {
    @TempDir lateinit var temp: Path

    @Test fun `malformed blueprint fails descriptor compilation without output`() {
        val output = temp.resolve("invalid")
        assertThrows(IllegalArgumentException::class.java) {
            DescriptorCompiler.main(arrayOf(InvalidBlueprint::class.java.name, "paper-1.21.4", output.toString()))
        }
        assertFalse(Files.exists(output))
    }

    @Test fun `declared providers land in the manifest and stay absent when undeclared`() {
        fun manifest(vararg providers: String): JsonObject {
            val output = temp.resolve("out" + providers.size)
            DescriptorCompiler.main(arrayOf(GreetingBlueprint::class.java.name, "paper-1.21.4", output.toString(), *providers))
            return JsonParser.parseString(Files.readString(output.resolve("extension.json"))).asJsonObject
        }
        assertFalse(manifest().has("providers"))
        assertFalse(manifest("[]").has("providers"))
        assertEquals(JsonParser.parseString("""[{"plugin":"LuckPerms","versions":"5.4..<6"}]"""),
            manifest("""[{"plugin":"LuckPerms","versions":"5.4..<6"}]""")["providers"])
        assertThrows(IllegalArgumentException::class.java) {
            DescriptorCompiler.main(arrayOf(GreetingBlueprint::class.java.name, "paper-1.21.4", temp.resolve("bad").toString(),
                """[{"plugin":"LuckPerms","versions":"6..<5"}]"""))
        }
    }
}
