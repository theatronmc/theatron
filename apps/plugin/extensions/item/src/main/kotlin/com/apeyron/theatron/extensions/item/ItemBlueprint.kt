package com.apeyron.theatron.extensions.item

import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.api.content.ItemEventsContract
import com.apeyron.theatron.api.content.ItemObservation
import com.apeyron.theatron.api.content.ItemInteractionContract
import com.apeyron.theatron.api.content.ItemCooldownContract
import com.apeyron.theatron.api.content.ItemChargeContract
import com.apeyron.theatron.api.content.ItemExperienceContract
import com.apeyron.theatron.api.content.ItemProjectileContract
import com.apeyron.theatron.api.content.CustomBlockEventsContract
import com.apeyron.theatron.api.content.FurnitureEventsContract
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension
import java.util.Locale

class ItemBlueprint : ExtensionBlueprint {
    override val runtimeClass = ItemRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:item", "2.14.1", target) {
        inventoryEntries()
        module(ItemReadContract.CAPABILITY.id(), ItemReadContract.VERSION)
        module(ItemEventsContract.CAPABILITY.id(), ItemEventsContract.VERSION)
        module(ItemInteractionContract.CAPABILITY.id(), ItemInteractionContract.VERSION)
        module(ItemCooldownContract.CAPABILITY.id(), ItemCooldownContract.VERSION)
        module(ItemProjectileContract.CAPABILITY.id(), ItemProjectileContract.VERSION)
        module(ItemChargeContract.CAPABILITY.id(), ItemChargeContract.VERSION)
        module(ItemExperienceContract.CAPABILITY.id(), ItemExperienceContract.VERSION)
        module(CustomBlockEventsContract.CAPABILITY.id(), CustomBlockEventsContract.VERSION)
        module(FurnitureEventsContract.CAPABILITY.id(), FurnitureEventsContract.VERSION)
        // An admitted interaction with placed furniture of the Item: reach, access and protection already decided by Content.
        entry("theatron:item.furniture-interact", "event", "Furniture interaction", FurnitureEventsContract.CAPABILITY.id()) {
            description("Runs once for each interaction with placed furniture of the Item that reach, access and protection admitted. One click is one interaction, whichever hands Paper reports.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            enumChoice("sneaking", "Sneaking", mapOf("any" to "Sneaking or standing", "sneaking" to "Only sneaking",
                "standing" to "Only standing"), default = "any", required = false)
            port("out", "output", label = "When the furniture is used")
            produces("theatron:item.block_position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
            port("anchor", "output", "value", "structured", context = "theatron:item.block_position",
                target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Furniture anchor")
            produces("theatron:item.furniture_instance", "string")
            port("instance", "output", "value", "string", context = "theatron:item.furniture_instance", label = "Furniture instance")
            // The state the click found, before any transition it takes; empty for furniture without states.
            produces("theatron:item.furniture_state", "string")
            port("state", "output", "value", "string", context = "theatron:item.furniture_state", label = "Current state")
            produces("theatron:item.item", "reference", ItemReadContract.ITEM_KIND)
            port("item", "output", "value", "reference", context = "theatron:item.item", target = ItemReadContract.ITEM_KIND, label = "Item")
        }
        // A state change of placed furniture of the Item, delivered once Content saved the new state.
        entry("theatron:item.furniture-state", "event", "Furniture state change", FurnitureEventsContract.CAPABILITY.id()) {
            description("Runs once for each state change of placed furniture of the Item, after the new state is saved. A player's admitted click moves the furniture from one of its states to the next; with a state set, only changes into that state run it.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            text("into", "Into state", 129, required = false)
            port("out", "output", label = "When the state changes")
            produces("theatron:item.block_position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
            port("anchor", "output", "value", "structured", context = "theatron:item.block_position",
                target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Furniture anchor")
            produces("theatron:item.furniture_instance", "string")
            port("instance", "output", "value", "string", context = "theatron:item.furniture_instance", label = "Furniture instance")
            produces("theatron:item.furniture_state", "string")
            port("state", "output", "value", "string", context = "theatron:item.furniture_state", label = "New state")
            produces("theatron:item.item", "reference", ItemReadContract.ITEM_KIND)
            port("item", "output", "value", "reference", context = "theatron:item.item", target = ItemReadContract.ITEM_KIND, label = "Item")
        }
        // Sprint 186: a player taking or leaving a seat or a bed of placed furniture of the Item, one root for both.
        entry("theatron:item.furniture-occupancy", "event", "Furniture occupancy", FurnitureEventsContract.CAPABILITY.id()) {
            description("Runs once when a player sits on or lies down on placed furniture of the Item, and once when they stand up or get up again, with why. Without a spot, seats and beds both run it; without a moment, both taking and leaving the spot do.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            enumChoice("spot", "Spot", mapOf("seat" to "Seats only", "bed" to "Beds only"), required = false)
            enumChoice("moment", "Moment", mapOf("entered" to "Only sitting or lying down", "left" to "Only standing or getting up"),
                required = false)
            port("out", "output", label = "When the occupancy changes")
            produces("theatron:item.block_position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
            port("anchor", "output", "value", "structured", context = "theatron:item.block_position",
                target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Furniture anchor")
            produces("theatron:item.furniture_instance", "string")
            port("instance", "output", "value", "string", context = "theatron:item.furniture_instance", label = "Furniture instance")
            produces("theatron:item.furniture_spot", "string")
            port("spot", "output", "value", "string", context = "theatron:item.furniture_spot", label = "Spot kind (seat or bed)")
            produces("theatron:item.furniture_spot_index", "integer")
            port("spotIndex", "output", "value", "integer", context = "theatron:item.furniture_spot_index", label = "Seat or bed index")
            // Empty on sitting or lying down.
            produces("theatron:item.furniture_leave_reason", "string")
            port("reason", "output", "value", "string", context = "theatron:item.furniture_leave_reason", label = "Why they left")
            produces("theatron:item.item", "reference", ItemReadContract.ITEM_KIND)
            port("item", "output", "value", "reference", context = "theatron:item.item", target = ItemReadContract.ITEM_KIND, label = "Item")
        }
        // Sprint 134 Ticket 05: a placed custom block's click, answered by one interaction binding of its Item's block profile.
        entry("theatron:item.block-interact", "event", "Custom block interaction", CustomBlockEventsContract.CAPABILITY.id()) {
            description("Runs once for each click on a placed custom block of the Item that protection allowed and that the named interaction binding of its block profile answers.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            text("bindingId", "Block interaction binding", 64)
            port("out", "output", label = "When the block is used")
            produces("theatron:item.block_position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
            port("position", "output", "value", "structured", context = "theatron:item.block_position",
                target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Block position")
            produces("theatron:item.item", "reference", ItemReadContract.ITEM_KIND)
            port("item", "output", "value", "reference", context = "theatron:item.item", target = ItemReadContract.ITEM_KIND, label = "Item")
        }
        entry("theatron:item.bottle-experience", "action", "Bottle experience", ItemExperienceContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Convert bottles × points-per-bottle experience points into experience bottles. Refused without change when experience or inventory room is short; the durability cost is paid only when it succeeds.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            boundedInteger("bottles", "Bottles", 1, 64)
            boundedInteger("pointsPerBottle", "Experience points per bottle", ItemExperienceContract.POINTS_PER_BOTTLE.toLong(), 1_000)
            boundedInteger("durability", "Durability cost", 0, 1_024, required = false)
            consumes("theatron:item.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
            port("details", "input", "value", "structured", context = "theatron:item.details",
                target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed physical source")
            port("in", "input", label = "Bottle")
            port("out", "output", label = "Bottled")
        }
        for (restore in listOf(false, true)) {
            entry(if (restore) "theatron:item.restore-charges" else "theatron:item.spend-charges", "action",
                if (restore) "Restore Item charges" else "Spend Item charges", ItemChargeContract.CAPABILITY.id()) {
                effect("at-most-once")
                description(if (restore) "Restore charges on the observed stack, clamped at its maximum."
                    else "Spend charges from the observed stack; refused without change when too few remain.")
                reference("item", "Item", ItemReadContract.ITEM_KIND)
                boundedInteger("amount", "Charges", 1, 1_000_000, required = false)
                consumes("theatron:item.charge_amount", "integer")
                port("amount", "input", "value", "integer", context = "theatron:item.charge_amount",
                    literalField = "amount", label = "Charges")
                consumes("theatron:item.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
                port("details", "input", "value", "structured", context = "theatron:item.details",
                    target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed physical source")
                port("in", "input", label = if (restore) "Restore" else "Spend")
                port("out", "output", label = "Charges committed")
            }
        }
        entry("theatron:item.launch-projectile", "action", "Launch an Item projectile", ItemProjectileContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Launch from the current player with explicit Item attribution, independent of the held stack. Velocity is 0.05–8; dispatch does not guarantee a hit.")
            reference("item", "Attributed Item", ItemReadContract.ITEM_KIND)
            text("projectile", "Minecraft projectile key", 74, required = false)
            consumes("theatron:item.projectile", "string")
            port("projectile", "input", "value", "string", context = "theatron:item.projectile",
                literalField = "projectile", label = "Projectile key")
            consumes("theatron:item.velocity", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("velocity", "input", "value", "structured", context = "theatron:item.velocity",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Velocity (0.05–8)")
            port("in", "input", label = "Launch")
            port("out", "output", label = "Dispatched")
        }
        for (write in listOf(false, true)) {
            entry(if (write) "theatron:item.set-cooldown" else "theatron:item.cooldown-ready",
                if (write) "action" else "condition",
                if (write) "Set Item cooldown" else "Item cooldown is ready",
                if (write) ItemCooldownContract.CAPABILITY.id() else ItemReadContract.CAPABILITY.id()) {
                reference("item", "Item", ItemReadContract.ITEM_KIND)
                text("name", "Namespaced cooldown name", maxLength = 128, required = false)
                consumes("theatron:item.cooldown_name", "string")
                port("name", "input", "value", "string", context = "theatron:item.cooldown_name",
                    literalField = "name", label = "Cooldown name")
                if (write) {
                    effect("at-most-once")
                    boundedInteger("ticks", "Cooldown ticks", 1, 1_728_000, required = false)
                    consumes("theatron:item.cooldown_ticks", "integer")
                    port("ticks", "input", "value", "integer", context = "theatron:item.cooldown_ticks",
                        literalField = "ticks", label = "Cooldown ticks")
                    port("in", "input", label = "Set cooldown")
                    port("out", "output", label = "Cooldown committed")
                } else port("result", "output", "condition", "boolean", label = "Cooldown is ready")
            }
        }
        entry("theatron:item.use", "behavior", "Use the observed Item", ItemInteractionContract.CAPABILITY.id()) {
            effect("at-most-once")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            text("bindingId", "Published Item binding", 64)
            consumes("theatron:item.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
            port("details", "input", "value", "structured", context = "theatron:item.details",
                target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed physical source")
            port("in", "input", label = "Admit the observation")
            port("out", "output", label = "Admission committed")
        }
        for (kind in ItemEventsContract.Kind.values()) {
            val id = kind.name.lowercase(Locale.ROOT).replace('_', '-')
            entry("theatron:item.$id", "event", "Item $id", ItemEventsContract.CAPABILITY.id()) {
                reference("item", "Item", ItemReadContract.ITEM_KIND)
                if (kind == ItemEventsContract.Kind.INTERACT) {
                    enumChoice("hand", "Hand", mapOf("main" to "Main hand", "off" to "Off hand", "any" to "Either hand"), default = "main", required = false)
                    enumChoice("button", "Button", mapOf("any" to "Either button", "left" to "Left", "right" to "Right"), default = "any", required = false)
                    enumChoice("target", "Target", mapOf("any" to "Any target", "air" to "Air", "block" to "Block", "entity" to "Entity"), default = "any", required = false)
                }
                if (kind == ItemEventsContract.Kind.HIT) {
                    produces("theatron:item.damage", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
                    port("damage", "output", "value", "structured", context = "theatron:item.damage",
                        target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Health the hit removed")
                }
                port("out", "output", label = "Item $id")
                produces("theatron:item.action_location", "structured", WorldLocation.TYPE_ID, WorldLocation.schema())
                port("actionLocation", "output", "value", "structured", context = "theatron:item.action_location",
                    target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = "Captured action location")
                produces("theatron:item.action_target", "string")
                port("actionTarget", "output", "value", "string", context = "theatron:item.action_target",
                    label = "Observed living target or actor UUID")
                produces("theatron:item.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
                port("details", "output", "value", "structured", context = "theatron:item.details",
                    target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed source and target")
                produces("theatron:item.item", "reference", ItemReadContract.ITEM_KIND)
                port("item", "output", "value", "reference", context = "theatron:item.item", target = ItemReadContract.ITEM_KIND, label = "Item")
                for ((key, type) in listOf("amount" to "integer", "material" to "string", "deployment" to "string")) {
                    produces("theatron:item.$key", type)
                    port(key, "output", "value", type, context = "theatron:item.$key", label = key)
                }
            }
        }
        entry("theatron:item.is-held", "condition", "Item is held", ItemReadContract.CAPABILITY.id()) {
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            enumChoice("hand", "Hand", mapOf("main" to "Main hand", "off" to "Off hand"), default = "main")
            port("result", "output", "condition", "boolean", label = "Item is held")
        }
    }
}
