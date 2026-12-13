package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import java.util.Locale

/** Protocol validation only. Trust, artifacts, scopes and execution belong to the host. */
object ExtensionStandard {
    @JvmStatic fun validateManifest(input: JsonElement): List<String> {
        val errors = StandardGrammar.validate(input, "manifest").toMutableList()
        if (errors.isNotEmpty()) return errors
        for (section in listOf("entries", "modules", "dependencies")) {
            val ids = input.items(section).map { it.text("id") }
            if (ids.distinct().size != ids.size) errors.add("Duplicate $section identity")
        }
        if (input.items("dependencies").any { it.text("id") == input.text("id") }) errors.add("Self dependency")
        val providers = input.items("providers")
        if (providers.map { it.text("plugin").lowercase(Locale.ROOT) }.distinct().size != providers.size) errors.add("Duplicate provider plugin")
        for (provider in providers) {
            val versions = provider.optionalText("versions") ?: continue
            if (!ProviderVersions.admitsSomeVersion(versions)) errors.add("Provider ${provider.text("plugin")} version range admits no version")
        }
        val namespace = input.text("id").substringBefore(':')
        val modules = input.items("modules").map { it.text("id") }.toSet()
        for (entry in input.items("entries")) {
            if (entry.text("id").substringBefore(':') != namespace) errors.add("Publisher namespace mismatch")
            errors.addAll(EntrySemantics.validate(entry, modules))
            if (errors.size >= 64) break
        }
        return errors.take(64)
    }

    @JvmStatic fun validateRelease(input: JsonElement, manifest: JsonElement): List<String> {
        val errors = StandardGrammar.validate(input, "release")
        if (errors.isNotEmpty()) return errors
        val extension = input.obj()["extension"]
        return if (extension.text("id") != manifest.text("id") || extension.text("version") != manifest.text("version") || input.obj()["target"] !in manifest.items("targets") || input.text("manifestSha256") != CanonicalJson.digest(manifest)) listOf("Release binding mismatch") else emptyList()
    }

    /** Validates a value against an admitted portable data shape, without executable callbacks. */
    @JvmStatic fun validateStructuredValue(schema: JsonElement, value: JsonElement): List<String> =
        ConfigurationSchema.value(schema, value)

    @JvmStatic fun validateConfiguration(entry: JsonElement, value: JsonElement): List<String> =
        ConfigurationSchema.value(entry.obj()["configuration"], value, constraints = entry.items("constraints"))
}
