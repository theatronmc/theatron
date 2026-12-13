package com.apeyron.theatron.plugin.extensions.local

import com.apeyron.theatron.extensions.host.ArtifactVerifier
import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.BuildIdentity
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Variants of the built example extension and of the item probe, written as an operator would drop them in the
 * local folder. A variant changes the manifest's identity, version, dependencies or providers; its entries stay
 * those of the code it carries, so only one variant of a package can run at a time.
 */
object LocalJars {
    @get:JvmStatic val example: Path get() = Path.of(System.getProperty("theatron.exampleJar"))
    @get:JvmStatic val itemProbe: Path get() = Path.of(System.getProperty("theatron.itemProbeJar"))

    private fun entries(source: Path): LinkedHashMap<String, ByteArray> = LinkedHashMap<String, ByteArray>().apply {
        ZipInputStream(Files.newInputStream(source)).use { zip ->
            while (true) { val entry = zip.nextEntry ?: break; put(entry.name, zip.readAllBytes()) }
        }
    }

    /** [source] with its manifest changed by [patch]; the descriptor, code and entries are untouched. */
    @JvmStatic @JvmOverloads fun patched(target: Path, source: Path = example, patch: (JsonObject) -> Unit): Path {
        val files = entries(source)
        val manifest = JsonParser.parseString(String(files.getValue("extension.json"))).asJsonObject
        patch(manifest)
        files["extension.json"] = CanonicalJson.encode(manifest).toByteArray()
        return zip(files, target)
    }

    /**
     * The example under another ID with entries of its own, depending on [dependsOn] (`id@version`). It passes
     * verification, which reads the manifest only, but its code registers the example's entries and cannot load.
     */
    @JvmStatic fun write(target: Path, id: String, vararg dependsOn: String): Path = patched(target) { manifest ->
        val prefix = manifest["id"].asString.substringBefore(':')
        manifest.addProperty("id", id)
        manifest.getAsJsonArray("entries").forEach {
            val entry = it.asJsonObject
            entry.addProperty("id", "$id-${entry["id"].asString.substringAfter("$prefix:")}")
        }
        manifest.add("dependencies", dependencies(dependsOn.toList()))
    }

    /**
     * The example under another ID of its own namespace, keeping its entries and so its code: it loads, but only
     * one such jar can run at a time, and it cannot join a set that already runs the example's entries.
     */
    @JvmStatic fun renamed(target: Path, id: String): Path = patched(target) { it.addProperty("id", id) }

    /** [source] depending on [dependsOn] (`id@version`). */
    @JvmStatic fun depending(target: Path, source: Path, vararg dependsOn: String): Path = patched(target, source) { manifest ->
        manifest.add("dependencies", dependencies(dependsOn.toList()))
    }

    /** [source] with another first entry description: same ID and version, other bytes and digests. */
    @JvmStatic @JvmOverloads fun redescribed(target: Path, description: String, source: Path = example): Path =
        patched(target, source) { it.getAsJsonArray("entries")[0].asJsonObject.getAsJsonObject("presentation").addProperty("description", description) }

    /** The example declaring [providers], each `plugin` or `plugin:range`. */
    @JvmStatic fun providing(target: Path, vararg providers: String): Path = patched(target) { manifest ->
        manifest.add("providers", JsonArray().apply { providers.forEach { provider -> add(JsonObject().apply {
            addProperty("plugin", provider.substringBefore(':'))
            if (':' in provider) addProperty("versions", provider.substringAfter(':'))
        }) } })
    }

    /** [source] with its runtime class cut short, so it verifies and then fails to link. */
    @JvmStatic @JvmOverloads fun brokenRuntime(target: Path, source: Path = example): Path {
        val files = entries(source)
        val runtime = JsonParser.parseString(String(files.getValue("theatron-extension-runtime.json"))).asJsonObject["runtimeClass"].asString
        val name = runtime.replace('.', '/') + ".class"
        files[name] = files.getValue(name).copyOf(16)
        return zip(files, target)
    }

    /** The admission request of [jar], as the Engine would hand it to the plugin for a first-party release. */
    @JvmStatic fun request(jar: Path): ArtifactRequest {
        val artifact = ArtifactVerifier.verifyLocal(jar, HostPlatform(BuildIdentity.target(), BuildIdentity.javaRelease()))
        val release = JsonObject().apply {
            addProperty("protocol", 1)
            add("extension", JsonObject().apply { addProperty("id", artifact.id); addProperty("version", artifact.version) })
            addProperty("target", BuildIdentity.target())
            addProperty("manifestSha256", artifact.manifestSha256)
            addProperty("artifactSha256", artifact.artifactSha256)
            add("provenance", JsonObject().apply { addProperty("publisher", "example:publisher"); addProperty("sourceRevision", "a".repeat(40)) })
        }
        return ArtifactRequest(jar, release)
    }

    private fun dependencies(list: List<String>) = JsonArray().apply { list.forEach { dependency -> add(JsonObject().apply {
        addProperty("id", dependency.substringBefore('@')); addProperty("version", dependency.substringAfter('@'))
    }) } }

    private fun zip(files: Map<String, ByteArray>, target: Path): Path {
        val output = ByteArrayOutputStream()
        ZipOutputStream(output).use { zip -> files.forEach { (name, bytes) -> zip.putNextEntry(ZipEntry(name)); zip.write(bytes); zip.closeEntry() } }
        Files.write(target, output.toByteArray())
        return target
    }
}
