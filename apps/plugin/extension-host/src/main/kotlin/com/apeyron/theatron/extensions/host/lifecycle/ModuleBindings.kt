package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.ContractVersion
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation
import com.apeyron.theatron.extensions.sdk.runtime.ModuleContracts
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContracts
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy

/** Revocable views of the existing module kernel's capabilities, not another module loader. */
class ModuleBindings(private val scheduler: HostScheduler) {
    private data class Binding(val key: ContractKey<*>, val implementation: Any)
    private val bindings = linkedMapOf<String, Binding>()
    private val revocations = linkedSetOf<(String) -> Unit>()

    fun <T : Any> provide(key: ContractKey<T>, implementation: T) {
        scheduler.assertServerThread()
        require(key.type.isInterface && key.type.isInstance(implementation)) { "Public module contracts must be interfaces" }
        if (AtMostOnceModuleContract::class.java.isAssignableFrom(key.type)) {
            require(!ReadOnlyModuleContract::class.java.isAssignableFrom(key.type)) { "Effect contracts cannot be read-only" }
            val operations = key.type.methods.filterNot { java.lang.reflect.Modifier.isStatic(it.modifiers) }
            require(operations.isNotEmpty() && operations.all {
                it.parameterCount == 1 && EffectRequest::class.java.isAssignableFrom(it.parameterTypes[0]) &&
                    it.returnType == EffectOperation::class.java
            }) { "Effect contracts require one typed request and an operation completion" }
        }
        if (ReadOnlyModuleContract::class.java.isAssignableFrom(key.type)) require(key.type.methods.none {
            AutoCloseable::class.java.isAssignableFrom(it.returnType) ||
                java.util.concurrent.CompletionStage::class.java.isAssignableFrom(it.returnType) ||
                EffectOperation::class.java.isAssignableFrom(it.returnType)
        }) { "Read-only contracts cannot return resource handles or asynchronous work" }
        require(!bindings.containsKey(key.id)) { "Module contract already bound: ${key.id}" }
        bindings[key.id] = Binding(key, implementation)
    }
    internal fun supportsAtMostOnce(contract: ContractVersion): Boolean {
        val binding = bindings[contract.id] ?: return false
        return ContractVersion(binding.key.id, binding.key.version).serves(contract) && AtMostOnceModuleContract::class.java.isAssignableFrom(binding.key.type)
    }
    fun available(): Set<ContractVersion> = bindings.values.map { ContractVersion(it.key.id, it.key.version) }.toSet()
    fun revoke(id: String) {
        scheduler.assertServerThread()
        if (bindings.remove(id) != null) revocations.toList().forEach { it(id) }
    }
    internal fun watchRevocations(callback: (String) -> Unit): AutoCloseable {
        revocations.add(callback)
        return AutoCloseable { revocations.remove(callback) }
    }
    internal fun readOnly(allowed: List<ContractVersion>, owner: ResourceOwner): ReadOnlyModuleContracts {
        val scoped = scoped(allowed, owner, readOnly = true)
        return object : ReadOnlyModuleContracts {
            override fun <T : ReadOnlyModuleContract> require(key: ContractKey<T>): T {
                require(ReadOnlyModuleContract::class.java.isAssignableFrom(key.type)) { "Contract does not declare a read-only surface" }
                return scoped.require(key)
            }
        }
    }
    /**
     * [generation] answers whether the Extension generation behind [owner] is live; it outlives [owner]
     * when the owner is one execution, and is what an effect call's [EffectInvocation.captureScope] reports.
     */
    internal fun scoped(allowed: List<ContractVersion>, owner: ResourceOwner, readOnly: Boolean = false, effect: EffectAdmission? = null,
                        generation: () -> Boolean = { owner.active }): ModuleContracts = object : ModuleContracts {
        override fun <T : Any> require(key: ContractKey<T>): T {
            scheduler.assertServerThread()
            check(owner.active) { "Extension scope is retired" }
            require(ContractVersion(key.id, key.version) in allowed) { "Undeclared module contract: ${key.id}" }
            val captured = bindings[key.id] ?: error("Module contract unavailable: ${key.id}")
            // The extension asks at the version it was built against; a newer minor of it serves it.
            require(ContractVersion(captured.key.id, captured.key.version).serves(key.id, key.version) && captured.key.type === key.type) { "Module contract type/version mismatch: ${key.id}" }
            val durable = AtMostOnceModuleContract::class.java.isAssignableFrom(key.type)
            require(!durable || effect != null) { "Effect contracts require an at-most-once action execution" }
            val proxy = Proxy.newProxyInstance(key.type.classLoader, arrayOf(key.type)) { proxy, method, arguments ->
                if (method.declaringClass == Any::class.java) {
                    when (method.name) {
                        "toString" -> "ScopedContract(${key.id})"
                        "hashCode" -> System.identityHashCode(proxy)
                        "equals" -> proxy === arguments?.firstOrNull()
                        else -> error("Unsupported object method")
                    }
                } else {
                    scheduler.assertServerThread()
                    check(owner.active && bindings[key.id] === captured) { "Module contract scope is retired: ${key.id}" }
                    if (durable) effect!!.claim(key, arguments)
                    try {
                        val invokeProvider = { method.invoke(captured.implementation, *(arguments ?: emptyArray())) }
                        val result = if (durable) EffectInvocation.invoke({
                            scheduler.assertServerThread()
                            check(owner.active && bindings[key.id] === captured) { "Module contract scope is retired: ${key.id}" }
                        }, {
                            scheduler.assertServerThread()
                            check(generation() && bindings[key.id] === captured) { "Extension generation is retired: ${key.id}" }
                        }, invokeProvider) else invokeProvider()
                        result.also {
                            if (durable) effect!!.submitted((it as EffectOperation<*>).id)
                            // Capability APIs return closeable registrations; own them before returning
                            // to extension code, including event subscriptions and display surfaces.
                            if (it is AutoCloseable) owner.own(it)
                            check(!readOnly || it !is AutoCloseable && it !is java.util.concurrent.CompletionStage<*> && it !is EffectOperation<*>) {
                                "Read-only contract returned a resource handle or asynchronous work"
                            }
                        }
                    } catch (failure: InvocationTargetException) { throw failure.targetException }
                }
            }
            return key.type.cast(proxy)
        }
    }
}
