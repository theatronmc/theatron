package example.items

import com.apeyron.theatron.api.content.ItemEventsContract
import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/** Independently packaged consumer: depends on public contracts, never Content or first-party Item. */
class ItemProbeBlueprint : ExtensionBlueprint {
    override val runtimeClass = ItemProbeRuntime::class.java.name
    override fun describe(target: String) = extension("example:item", "1.0.0", target) {
        module(ItemReadContract.CAPABILITY.id(), ItemReadContract.VERSION)
        module(ItemEventsContract.CAPABILITY.id(), ItemEventsContract.VERSION)
        entry("example:item.has-stack", "condition", "Holds an Item stack", ItemReadContract.CAPABILITY.id()) {
            port("result", "output", "condition", "boolean", label = "Has stack")
        }
        entry("example:item.hit", "event", "Item hit", ItemEventsContract.CAPABILITY.id()) {
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            port("out", "output", label = "Hit")
            produces("example:item.count", "integer")
            port("count", "output", "value", "integer", context = "example:item.count", label = "Stack count")
        }
    }
}
