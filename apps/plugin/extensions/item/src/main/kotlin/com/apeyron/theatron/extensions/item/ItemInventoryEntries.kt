package com.apeyron.theatron.extensions.item

import com.apeyron.theatron.api.content.ItemInventoryContract
import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*
import java.util.Locale

internal fun DescriptorBuilder.inventoryEntries() {
    module(ItemInventoryContract.CAPABILITY.id(), ItemInventoryContract.VERSION)
    for (operation in ItemInventoryContract.Operation.values()) for (custom in listOf(true, false)) {
        val verb = if (operation == ItemInventoryContract.Operation.GIVE) "Give" else "Take available"
        entry(inventoryId(operation, custom), "action", "$verb ${if (custom) "Custom Item" else "vanilla items"}",
            ItemInventoryContract.CAPABILITY.id()) {
            effect("at-most-once")
            description(if (operation == ItemInventoryContract.Operation.GIVE)
                "Give the full quantity in valid stacks; overflow is dropped at the player. No retry or refund after partial dispatch."
                else "Remove up to the requested quantity across storage, armor and offhand; zero matches continue. Vanilla selection excludes custom carriers.")
            if (custom) reference("item", "Custom Item", ItemReadContract.ITEM_KIND)
            else {
                text("material", "Minecraft material key", 128, required = false)
                consumes("theatron:item.inventory_material", "string")
                port("material", "input", "value", "string", context = "theatron:item.inventory_material",
                    literalField = "material", label = "Material")
            }
            boundedInteger("amount", "Amount", 1, 64, required = false)
            consumes("theatron:item.inventory_amount", "integer")
            port("amount", "input", "value", "integer", context = "theatron:item.inventory_amount",
                literalField = "amount", label = "Amount (1–64)")
            port("in", "input", label = verb)
            port("out", "output", label = "Applied")
        }
    }
}

internal fun EntryRegistrar.inventoryEntries() {
    val contract = ContractKey(ItemInventoryContract.CAPABILITY.id(), ItemInventoryContract.VERSION, ItemInventoryContract::class.java)
    for (operation in ItemInventoryContract.Operation.values()) for (custom in listOf(true, false)) {
        action(inventoryId(operation, custom)) { context ->
            val selection = if (custom) context.configuration().getAsJsonObject("item").let {
                ItemInventoryContract.Custom(RuntimeResourceReference(it["kind"].asString, it["key"].asString))
            } else ItemInventoryContract.Vanilla((context.values.getValue("theatron:item.inventory_material") as EntryValue.StringValue).value)
            val amount = Math.toIntExact((context.values.getValue("theatron:item.inventory_amount") as EntryValue.IntegerValue).value)
            val submitted = context.contracts.require(contract).inventory(ItemInventoryContract.Request(
                requireNotNull(context.playerId), selection, amount, operation))
            val result = context.awaitCompletion(submitted.completion)
            if (result == ItemInventoryContract.Result.APPLIED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("item.inventory-${result.name.lowercase(Locale.ROOT).replace('_', '-')}",
                "Item inventory effect was not applied")
        }
    }
}

private fun inventoryId(operation: ItemInventoryContract.Operation, custom: Boolean): String {
    val kind = if (custom) "custom" else "vanilla"
    return if (operation == ItemInventoryContract.Operation.GIVE) "theatron:item.give-$kind"
        else "theatron:item.take-$kind-available"
}
