package com.apeyron.theatron.extensions.combat

import com.apeyron.theatron.api.content.ItemBleedContract
import com.apeyron.theatron.api.content.ItemComboContract
import com.apeyron.theatron.api.content.ItemExplosiveContract
import com.apeyron.theatron.api.content.ItemObservation
import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.api.content.ItemThrustContract
import com.apeyron.theatron.api.player.PlayerHealingContract
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.world.WorldLightningContract
import com.apeyron.theatron.api.world.WorldEntityDashStrikesContract
import com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract
import com.apeyron.theatron.api.world.WorldEntityTargetsContract
import com.apeyron.theatron.api.world.WorldEntityEffectsContract
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/** First-party combat abilities: bounded configuration over module-owned operations, never Paper. */
class CombatBlueprint : ExtensionBlueprint {
    override val runtimeClass = CombatRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:combat", "1.9.3", target) {
        module(PlayerHealingContract.CAPABILITY.id(), PlayerHealingContract.VERSION)
        module(ItemBleedContract.CAPABILITY.id(), ItemBleedContract.VERSION)
        module(WorldLightningContract.CAPABILITY.id(), WorldLightningContract.VERSION)
        module(WorldEntityDashStrikesContract.CAPABILITY.id(), WorldEntityDashStrikesContract.VERSION)
        module(WorldEntityFilteredStrikesContract.CAPABILITY.id(), WorldEntityFilteredStrikesContract.VERSION)
        module(WorldEntityTargetsContract.CAPABILITY.id(), WorldEntityTargetsContract.VERSION)
        module(WorldEntityEffectsContract.CAPABILITY.id(), WorldEntityEffectsContract.VERSION)
        module(ItemComboContract.CAPABILITY.id(), ItemComboContract.VERSION)
        module(ItemThrustContract.CAPABILITY.id(), ItemThrustContract.VERSION)
        module(ItemExplosiveContract.CAPABILITY.id(), ItemExplosiveContract.VERSION)
        entry("theatron:combat.combo", "action", "Combo", ItemComboContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Counts consecutive confirmed hits on the same target with this Item. The hit that reaches the threshold " +
                "launches the target after vanilla knockback and starts the count again; another target, another held item " +
                "or a pause longer than the window also starts again. Hits that dealt nothing never count.")
            reference("item", "Source Item", ItemReadContract.ITEM_KIND)
            boundedInteger("hits", "Hits to finish", ItemComboContract.MIN_HITS.toLong(), ItemComboContract.MAX_HITS.toLong())
            boundedInteger("window", "Ticks allowed between hits", 1, ItemComboContract.MAX_WINDOW_TICKS.toLong())
            boundedDecimal("horizontal", "Final horizontal knockback", "0", "16")
            boundedDecimal("vertical", "Final vertical knockback", "0", "16")
            consumes("theatron:combat.victim", "string")
            port("victim", "input", "value", "string", context = "theatron:combat.victim", label = "Victim UUID")
            consumes("theatron:combat.damage", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("damage", "input", "value", "structured", context = "theatron:combat.damage",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Confirmed hit damage")
            port("in", "input", label = "Hit")
            port("out", "output", label = "Counted")
            port("finished", "output", label = "Combo finished")
            produces("theatron:combat.combo-count", "integer")
            port("count", "output", "value", "integer", context = "theatron:combat.combo-count", label = "Hits in the combo")
        }
        entry("theatron:combat.lightning", "action", "Lightning", WorldLightningContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Calls down lightning where the player looks, resolved when it strikes. Damaging bolts are vanilla bolts attributed to the player; visual bolts harm nothing. Wait first for a delay.")
            boundedInteger("range", "Range in blocks", 1, WorldLightningContract.MAX_RANGE.toLong())
            boundedInteger("strikes", "Strikes", 1, WorldLightningContract.MAX_STRIKES.toLong())
            boundedDecimal("spread", "Spread radius in blocks", "0", "4")
            enumChoice("mode", "Mode", mapOf("damaging" to "Damaging bolts", "visual" to "Visual only"))
            port("in", "input", label = "Strike")
            port("out", "output", label = "Struck")
            produces("theatron:combat.strikes", "integer")
            port("strikes", "output", "value", "integer", context = "theatron:combat.strikes", label = "Strikes that stood")
        }
        entry("theatron:combat.bleed", "action", "Bleeding", ItemBleedContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("By chance, bleeds the connected victim: damage every interval for the duration. A new hit refreshes the bleed; bleed damage never starts one.")
            reference("item", "Source Item", ItemReadContract.ITEM_KIND)
            boundedDecimal("chance", "Chance to bleed (0–1)", "0", "1")
            boundedDecimal("damage", "Damage per tick", "0.01", "2048")
            boundedInteger("interval", "Ticks between hits", ItemBleedContract.MIN_INTERVAL_TICKS.toLong(), ItemBleedContract.MAX_DURATION_TICKS.toLong())
            boundedInteger("duration", "Duration in ticks", ItemBleedContract.MIN_INTERVAL_TICKS.toLong(), ItemBleedContract.MAX_DURATION_TICKS.toLong())
            atMost("interval", "duration", "The interval cannot exceed the duration")
            consumes("theatron:combat.victim", "string")
            port("victim", "input", "value", "string", context = "theatron:combat.victim", label = "Victim UUID")
            port("in", "input", label = "Bleed")
            port("out", "output", label = "Bleeding")
            port("missed", "output", label = "Chance missed")
        }
        entry("theatron:combat.hit-effect", "action", "Effect on hit", WorldEntityEffectsContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Applies one supported potion effect to the victim of a confirmed Item hit.")
            enumChoice("effect", "Effect", linkedMapOf("minecraft:poison" to "Poison", "minecraft:slowness" to "Slowness",
                "minecraft:weakness" to "Weakness", "minecraft:wither" to "Wither", "minecraft:blindness" to "Blindness",
                "minecraft:glowing" to "Glowing"))
            boundedInteger("durationTicks", "Duration in ticks", 1, 1200)
            boundedInteger("amplifier", "Amplifier", 0, 4)
            consumes("theatron:combat.victim", "string")
            port("victim", "input", "value", "string", context = "theatron:combat.victim", label = "Victim UUID")
            port("in", "input", label = "Apply effect"); port("out", "output", label = "Applied")
        }
        entry("theatron:combat.hit-knockback", "action", "Knockback on hit", WorldEntityEffectsContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Replaces the confirmed hit victim's velocity away from the player.")
            boundedDecimal("strength", "Strength", "0.1", "4")
            consumes("theatron:combat.victim", "string")
            port("victim", "input", "value", "string", context = "theatron:combat.victim", label = "Victim UUID")
            port("in", "input", label = "Push"); port("out", "output", label = "Applied")
        }
        entry("theatron:combat.lifeleech", "action", "Lifeleech", PlayerHealingContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Heals the attacker by the configured amount, never more than the connected hit damage or the missing health.")
            boundedDecimal("amount", "Health restored per hit", "0.01", "2048")
            consumes("theatron:combat.damage", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("damage", "input", "value", "structured", context = "theatron:combat.damage",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Confirmed hit damage")
            port("in", "input", label = "Leech")
            port("out", "output", label = "Applied")
            produces("theatron:combat.healed", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("healed", "output", "value", "structured", context = "theatron:combat.healed",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Health restored")
        }
        entry("theatron:combat.filtered-cone", "action", "Filtered cone attack", WorldEntityFilteredStrikesContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Damages each eligible living target in front of the player once: within range and angle, in line of sight, " +
                "nearest first up to the cap. Continues when at least one target lost health; nothing is refunded otherwise.")
            cone()
            boundedInteger("maxTargets", "Most targets struck", 1, WorldEntityTargetsContract.MAX_TARGETS.toLong())
            boundedDecimal("damage", "Damage per target", "0.01", "2048")
            consumes("theatron:combat.excluded-target", "string")
            port("excludedTarget", "input", "value", "string", context = "theatron:combat.excluded-target", label = "Direct melee target")
            port("in", "input", label = "Strike")
            port("out", "output", label = "At least one target hit")
            produces("theatron:combat.hits", "integer")
            port("hits", "output", "value", "integer", context = "theatron:combat.hits", label = "Targets that lost health")
            produces("theatron:combat.dealt", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("dealt", "output", "value", "structured", context = "theatron:combat.dealt",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Total health removed")
        }
        entry("theatron:combat.cone-targets", "condition", "Cone has a target", WorldEntityTargetsContract.CAPABILITY.id()) {
            description("True when a cone attack with the same range and angle would find an eligible target now. " +
                "Reads only: branch on it before paying charges or a cooldown, so a cone into nothing costs nothing.")
            cone()
            port("result", "output", "condition", "boolean", label = "A target is in the cone")
        }
        // Charged thrust: right-click charges, left-click releases, then the program pays and thrusts.
        entry("theatron:combat.thrust-charge", "action", "Charge a thrust", ItemThrustContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Starts charging a thrust with the observed stack; holding costs nothing. The charge is full after the charge time. " +
                "Releasing below the minimum or after the longest hold cancels it, and so do changing slot, dropping an item, " +
                "swapping hands, leaving, dying or changing world.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            boundedInteger("chargeTicks", "Ticks to a full charge", 1, ItemThrustContract.MAX_TICKS.toLong())
            boundedDecimal("minimumCharge", "Least charge that thrusts (0–1)", "0", "1")
            boundedInteger("maximumHold", "Longest hold in ticks", 1, ItemThrustContract.MAX_TICKS.toLong())
            atMost("chargeTicks", "maximumHold", "The charge must be able to fill before the longest hold ends")
            details()
            port("in", "input", label = "Charge")
            port("out", "output", label = "Charging")
        }
        entry("theatron:combat.thrust-release", "action", "Release a thrust", ItemThrustContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Releases the running charge from the observed stack and reports how full it was. With no charge, below the " +
                "minimum, after the longest hold or from another slot it cancels the charge instead, so nothing after it runs or pays.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            details()
            port("in", "input", label = "Release")
            port("out", "output", label = "Released")
            produces("theatron:combat.charge", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("charge", "output", "value", "structured", context = "theatron:combat.charge",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Charge (0–1)")
        }
        entry("theatron:combat.thrust", "action", "Thrust", WorldEntityDashStrikesContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Strikes along the player's view: each eligible living target within range and radius of the view line, in " +
                "line of sight, nearest first up to the cap, once. Damage and knockback run from their minimum to full with the " +
                "connected charge. An optional dashSpeed moves the caster forward, scaled by charge; omitted means no dash. " +
                "Continues when at least one target lost health; nothing is refunded otherwise.")
            boundedDecimal("range", "Range in blocks", "1", "32")
            boundedDecimal("radius", "Reach around the view line in blocks", "0.1", "4")
            boundedInteger("maxTargets", "Most targets struck", 1, WorldEntityTargetsContract.MAX_TARGETS.toLong())
            boundedDecimal("minimumDamage", "Damage per target at no charge", "0.01", "2048")
            boundedDecimal("damage", "Damage per target at full charge", "0.01", "2048")
            atMost("minimumDamage", "damage", "The minimum damage cannot exceed the full damage")
            boundedDecimal("dashSpeed", "Caster dash speed at full charge (blocks per tick)", "0", "2", required = false)
            boundedDecimal("minimumKnockback", "Knockback at no charge", "0", "16")
            boundedDecimal("knockback", "Knockback at full charge", "0", "16")
            atMost("minimumKnockback", "knockback", "The minimum knockback cannot exceed the full knockback")
            consumes("theatron:combat.charge", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("charge", "input", "value", "structured", context = "theatron:combat.charge",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Charge (0–1)")
            port("in", "input", label = "Thrust")
            port("out", "output", label = "At least one target hit")
            produces("theatron:combat.hits", "integer")
            port("hits", "output", "value", "integer", context = "theatron:combat.hits", label = "Targets that lost health")
            produces("theatron:combat.dealt", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
            port("dealt", "output", "value", "structured", context = "theatron:combat.dealt",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Total health removed")
        }
        // The launch pays its own charges in Content's one operation: no output to spend from, so no program can pay twice.
        entry("theatron:combat.projectile", "action", "Fireball or wither skull", ItemExplosiveContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Fires a fireball or a wither skull from the player, held at the configured speed until it lands. There it " +
                "damages the entity it strikes and, with an explosion power, each eligible living target around it, every hit a real " +
                "damage event credited to the player and this Item. Terrain is off unless set to protected, which breaks each block " +
                "only where a normal break would be allowed; nothing burns. The launch spends the configured charges from the " +
                "observed stack itself, once, and only when it launches; with too few it is refused and launches nothing. Do not " +
                "add a spend after it.")
            reference("item", "Item", ItemReadContract.ITEM_KIND)
            enumChoice("kind", "Projectile", mapOf("fireball" to "Fireball", "wither-skull" to "Wither skull",
                "charged-wither-skull" to "Charged wither skull"))
            boundedDecimal("speed", "Speed in blocks per tick", "0.05", "8")
            boundedDecimal("power", "Explosion power (0 explodes nothing)", "0", "4")
            enumChoice("terrain", "Terrain", mapOf("none" to "Breaks no blocks", "protected" to "Breaks blocks protection allows"),
                default = "none", required = false)
            boundedInteger("charges", "Charges the use needs", 0, ItemExplosiveContract.MAX_CHARGES.toLong(), required = false)
            details()
            port("in", "input", label = "Launch")
            port("out", "output", label = "Launched and paid")
        }
    }
}

private fun EntryBuilder.cone() {
    boundedDecimal("range", "Range in blocks", "1", "32")
    boundedDecimal("angle", "Cone angle in degrees", "1", "180")
}

/** The owning Item event's details: the admitted physical stack a charge is held to. */
private fun EntryBuilder.details() {
    consumes("theatron:combat.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
    port("details", "input", "value", "structured", context = "theatron:combat.details",
        target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed physical source")
}
