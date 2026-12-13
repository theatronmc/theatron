package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonPrimitive
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets.UTF_8

/** Runtime class names never enter the cloud configuration grammar or semantic node identity. */
internal object RuntimeDescriptor {
    fun entrypoint(entries: Map<String, ByteArray>): String {
        val bytes = entries["theatron-extension-runtime.json"]
            ?: throw AdmissionException("runtime.missing", "Missing runtime descriptor")
        try {
            val decoder = UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
            val descriptor = CanonicalJson.parseCanonical(decoder.decode(ByteBuffer.wrap(bytes)).toString()).asJsonObject
            admission(descriptor.keySet() == setOf("protocol", "runtimeClass") && descriptor["protocol"] == JsonPrimitive(EXTENSION_RUNTIME_ABI) && descriptor["runtimeClass"]?.isJsonPrimitive == true && descriptor["runtimeClass"].asJsonPrimitive.isString,
                "runtime.invalid") { "Unsupported runtime descriptor" }
            val name = descriptor["runtimeClass"].asString
            admission(name.length <= 256 && name.matches(Regex("[A-Za-z_$][A-Za-z0-9_$]*(\\.[A-Za-z_$][A-Za-z0-9_$]*)+")), "runtime.invalid") { "Invalid runtime class name" }
            admission(entries.containsKey(name.replace('.', '/') + ".class"), "runtime.missing-class") { "Runtime entrypoint must be defined by its own JAR" }
            return name
        } catch (failure: AdmissionException) { throw failure }
        catch (failure: Exception) { throw AdmissionException("runtime.invalid", "Malformed runtime descriptor", failure) }
    }
}
