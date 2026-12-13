package com.apeyron.theatron.extensions.host

import java.io.ByteArrayInputStream
import java.net.URL
import java.net.URI
import java.net.URLConnection
import java.net.URLStreamHandler

/**
 * Parent-first API identity, then the extension's own verified bytes, then the class loaders of its
 * declared and resolved provider plugins. No other plugin is visible, and a provider never supplies a
 * class the extension defines itself.
 */
internal class VerifiedClassLoader(
    private val artifact: VerifiedArtifact,
    parent: ClassLoader,
    private val providers: List<ClassLoader> = emptyList(),
) : ClassLoader(parent) {
    override fun loadClass(name: String, resolve: Boolean): Class<*> = synchronized(getClassLoadingLock(name)) {
        val type = findLoadedClass(name)
            ?: attempt { parent.loadClass(name) }
            ?: attempt { findClass(name) }
            ?: providers.firstNotNullOfOrNull { provider -> attempt { provider.loadClass(name) } }
            ?: throw ClassNotFoundException(name)
        if (resolve) resolveClass(type)
        type
    }

    private inline fun attempt(load: () -> Class<*>): Class<*>? =
        try { load() } catch (_: ClassNotFoundException) { null }

    override fun findClass(name: String): Class<*> {
        val bytes = artifact.resource(name.replace('.', '/') + ".class") ?: throw ClassNotFoundException(name)
        return defineClass(name, bytes, 0, bytes.size)
    }

    override fun findResource(name: String): URL? {
        val bytes = artifact.resource(name) ?: return null
        return URL.of(URI("theatron-extension", artifact.artifactSha256 + "/" + name, null), object : URLStreamHandler() {
            override fun openConnection(url: URL) = object : URLConnection(url) {
                override fun connect() { connected = true }
                override fun getInputStream() = ByteArrayInputStream(bytes)
            }
        })
    }

    override fun findResources(name: String): java.util.Enumeration<URL> =
        java.util.Collections.enumeration(listOfNotNull(findResource(name)))
}
