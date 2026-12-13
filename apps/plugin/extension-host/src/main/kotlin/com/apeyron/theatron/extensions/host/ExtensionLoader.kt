package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension
import java.lang.reflect.Modifier

class LoadedExtension internal constructor(
    val artifact: VerifiedArtifact,
    val entries: Map<String, RegisteredEntry>,
    internal val runtime: RuntimeExtension,
)

/** Admission and bytecode type checks finish for the complete set before runtime initialization. */
object ExtensionLoader {
    /**
     * [providers] holds, by extension ID, the class loaders of its declared and resolved provider plugins;
     * [external] the extensions already loaded that [artifacts] may depend on.
     */
    @JvmStatic @JvmOverloads fun load(
        artifacts: List<VerifiedArtifact>,
        contracts: Set<ContractVersion>,
        providers: Map<String, List<ClassLoader>> = emptyMap(),
        external: List<VerifiedArtifact> = emptyList(),
    ): List<LoadedExtension> {
        val plan = ActivationPlan.resolve(artifacts, contracts, external)
        val constructors = plan.map { artifact ->
            try {
                val loader = VerifiedClassLoader(artifact, RuntimeExtension::class.java.classLoader, providers[artifact.id].orEmpty())
                val type = Class.forName(artifact.runtimeClass, false, loader)
                admission(type.classLoader === loader, "runtime.identity") { "Entrypoint must not resolve from host classpath" }
                admission(RuntimeExtension::class.java.isAssignableFrom(type) && !Modifier.isAbstract(type.modifiers), "runtime.type") { "${artifact.id} entrypoint must implement RuntimeExtension" }
                val constructor = type.getConstructor()
                admission(Modifier.isPublic(type.modifiers), "runtime.type") { "Entrypoint must be public" }
                artifact to constructor
            } catch (failure: AdmissionException) { throw failure }
            catch (failure: Exception) { throw AdmissionException("runtime.type", "Cannot link ${artifact.id}", failure) }
            catch (failure: LinkageError) { throw AdmissionException("runtime.linkage", "Cannot link ${artifact.id}", failure) }
        }
        return constructors.map { (artifact, constructor) ->
            try {
                val runtime = constructor.newInstance() as RuntimeExtension
                val registration = RuntimeRegistration(artifact)
                try {
                    runtime.register(registration)
                    LoadedExtension(artifact, registration.seal(), runtime)
                } catch (failure: Throwable) {
                    registration.abort()
                    throw failure
                }
            } catch (failure: AdmissionException) { throw failure }
            catch (failure: Exception) { throw AdmissionException("runtime.registration", "Cannot register ${artifact.id}", failure) }
            catch (failure: LinkageError) { throw AdmissionException("runtime.linkage", "Cannot initialize ${artifact.id}", failure) }
            catch (failure: AssertionError) { throw AdmissionException("runtime.registration", "Cannot register ${artifact.id}", failure) }
        }
    }
}
