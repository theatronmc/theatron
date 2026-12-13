package com.apeyron.theatron.extensions.tooling

import com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.extensions.standard.ExtensionStandard
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.nio.file.Path
import kotlin.io.path.createDirectories
import kotlin.io.path.writeText

/** Runs during an extension author's local build, never inside the cloud. */
object DescriptorCompiler {
    @JvmStatic fun main(args: Array<String>) {
        require(args.size in 3..4) { "Expected blueprint class, exact target, output directory and optional providers JSON" }
        val blueprint = Class.forName(args[0]).getDeclaredConstructor().newInstance() as ExtensionBlueprint
        val manifest = blueprint.describe(args[1])
        val providers = args.getOrNull(3)?.let { JsonParser.parseString(it).asJsonArray }
        // Undeclared providers stay absent, so manifests without them keep their canonical digest.
        if (providers != null && !providers.isEmpty) manifest.add("providers", providers)
        val errors = ExtensionStandard.validateManifest(manifest)
        require(errors.isEmpty()) { "Invalid extension: ${errors.joinToString("; ")}" }
        val runtimeType = Class.forName(blueprint.runtimeClass, false, blueprint.javaClass.classLoader)
        require(RuntimeExtension::class.java.isAssignableFrom(runtimeType)) { "Runtime entrypoint must implement RuntimeExtension" }
        runtimeType.getConstructor()
        val output = Path.of(args[2]).createDirectories()
        output.resolve("extension.json").writeText(CanonicalJson.encode(manifest), Charsets.UTF_8)
        val runtime = JsonObject().apply { addProperty("protocol", EXTENSION_RUNTIME_ABI); addProperty("runtimeClass", blueprint.runtimeClass) }
        output.resolve("theatron-extension-runtime.json").writeText(CanonicalJson.encode(runtime), Charsets.UTF_8)
    }
}
