package com.apeyron.theatron.extensions.host

import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream

internal object ArtifactArchive {
    const val MAX_ENTRIES = 4096
    const val MAX_ENTRY_BYTES = 8 * 1024 * 1024
    const val MAX_EXPANDED_BYTES = 64 * 1024 * 1024
    private val sharedPrefixes = listOf("kotlin/", "kotlinx/", "com/apeyron/theatron/api/",
        "com/apeyron/theatron/extensions/sdk/", "com/apeyron/theatron/extensions/standard/",
        "com/apeyron/theatron/extensions/host/", "com/apeyron/theatron/extensions/tooling/")

    fun read(bytes: ByteArray, javaRelease: Int): Map<String, ByteArray> {
        val entries = linkedMapOf<String, ByteArray>()
        var expanded = 0
        var count = 0
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                admission(++count <= MAX_ENTRIES, "archive.entries") { "Too many archive entries" }
                val name = entry.name
                admission(name.length <= 1024 && !name.startsWith('/') && '\\' !in name && '\u0000' !in name &&
                    name.removeSuffix("/").split('/').none { it.isEmpty() || it == "." || it == ".." }, "archive.path") { "Invalid archive path" }
                admission(!entries.containsKey(name), "archive.duplicate") { "Duplicate archive path: $name" }
                // Multi-release classes would create two definitions of runtime identity. They are
                // unsupported in this first SDK, including otherwise-private multi-release classes.
                admission(!name.startsWith("META-INF/versions/"), "archive.multirelease") { "Multi-release entries are unsupported" }
                admission(sharedPrefixes.none(name::startsWith), "archive.shared-class") { "Extension shadows host API/runtime: $name" }
                admission(name !in setOf("paper-plugin.yml", "plugin.yml", "theatron-module.yml", "module-info.class"), "archive.role") { "Extension is not a module or Paper plugin" }
                val limit = if (name == "extension.json" || name == "theatron-extension-runtime.json") 1_048_576 else MAX_ENTRY_BYTES
                val content = zip.readNBytes(limit + 1)
                admission(content.size <= limit, "archive.entry-limit") { "Oversized entry: $name" }
                expanded += content.size
                admission(expanded <= MAX_EXPANDED_BYTES, "archive.expanded-limit") { "Archive exceeds expanded byte budget" }
                if (name.endsWith(".class")) {
                    admission(content.size >= 8 && content.take(4).map { it.toInt() and 255 } == listOf(202, 254, 186, 190), "archive.bytecode") { "Invalid class header: $name" }
                    val major = ((content[6].toInt() and 255) shl 8) or (content[7].toInt() and 255)
                    val minor = ((content[4].toInt() and 255) shl 8) or (content[5].toInt() and 255)
                    admission(major in 45..(javaRelease + 44) && minor != 65535, "archive.bytecode") { "Unsupported class version: $name" }
                }
                entries[name] = content
                zip.closeEntry()
            }
        }
        return entries
    }
}
