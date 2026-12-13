package acme.probe

import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.LifecycleContext
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension
import net.luckperms.api.LuckPermsProvider

class LuckPermsProbeBlueprint : ExtensionBlueprint {
    override val runtimeClass: String = LuckPermsProbeRuntime::class.java.name
    override fun describe(target: String) = extension("acme:luckperms-probe", "1.0.0", target) {
        module("theatron:flow", "1.0.0")
        entry("acme:luckperms-version", "value", "LuckPerms version", "theatron:flow") {
            scopes("server")
            produces("acme:luckperms-version", "string")
            port("result", "output", "value", "string", context = "acme:luckperms-version")
        }
    }
}

class LuckPermsProbeRuntime : RuntimeExtension {
    private var version = ""

    override fun register(entries: EntryRegistrar) {
        entries.value("acme:luckperms-version") { EntryValue.StringValue(version) }
    }

    override fun initialize(context: LifecycleContext) {
        val luckPerms = LuckPermsProvider.get()
        version = luckPerms.pluginMetadata.version
        context.logger.info("LUCKPERMS_PROBE initialized luckperms=$version")
    }

    override fun shutdown(context: LifecycleContext) {
        context.logger.info("LUCKPERMS_PROBE shutdown")
    }
}
