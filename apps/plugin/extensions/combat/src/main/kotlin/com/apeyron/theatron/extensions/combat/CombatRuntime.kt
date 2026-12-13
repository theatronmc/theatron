package com.apeyron.theatron.extensions.combat

import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.content.ItemBleedContract
import com.apeyron.theatron.api.content.ItemComboContract
import com.apeyron.theatron.api.content.ItemExplosiveContract
import com.apeyron.theatron.api.content.ItemThrustContract
import com.apeyron.theatron.api.world.ExplosiveProjectile
import com.apeyron.theatron.api.player.PlayerHealingContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.WorldLightningContract
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.world.EntityTargetShape
import com.apeyron.theatron.api.world.WorldEntityDashStrikesContract
import com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract
import com.apeyron.theatron.api.world.WorldEntityStrikesContract
import com.apeyron.theatron.api.world.WorldEntityTargetsContract
import com.apeyron.theatron.api.world.WorldEntityEffectsContract
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.EvaluationContext
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension
import com.google.gson.JsonObject
import java.math.BigDecimal
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ThreadLocalRandom

class CombatRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.action("theatron:combat.lifeleech") { context ->
            val amount = BigDecimal(context.configuration()["amount"].asString).toDouble()
            val damage = binary64(context.values.getValue("theatron:combat.damage"))
            // A hit that dealt nothing has nothing to leech; the heal operation is never claimed.
            if (!(damage > 0)) return@action refused(AbilityOutcome.NO_ELIGIBLE_TARGET)
            // The module caps the smaller of the two by missing health and reports the exact delta.
            val operation = context.contracts.require(HEALING).heal(
                PlayerHealingContract.Request(requireNotNull(context.playerId), minOf(amount, damage)))
            val healing = context.awaitCompletion(operation.completion)
            if (healing.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out", mapOf("theatron:combat.healed" to
                EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(healing.restored()).toJson())))
            else refused(healing.outcome())
        }
        entries.action("theatron:combat.bleed") { context ->
            val config = context.configuration()
            val raw = (context.values.getValue("theatron:combat.victim") as EntryValue.StringValue).value
            val victim = runCatching { UUID.fromString(raw) }.getOrNull()?.takeIf { it.toString() == raw }
                ?: return@action bleedRefused(AbilityOutcome.NO_ELIGIBLE_TARGET)
            // A missed chance claims nothing; the reference's roll, drawn once per confirmed hit.
            if (!(ThreadLocalRandom.current().nextDouble() < BigDecimal(config["chance"].asString).toDouble()))
                return@action ExecutionOutcome.Completed("missed")
            val item = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val operation = context.contracts.require(BLEEDS).bleed(ItemBleedContract.Request(requireNotNull(context.playerId),
                item, victim, BigDecimal(config["damage"].asString).toDouble(), config["interval"].asInt,
                config["duration"].asInt, "theatron:combat.bleed"))
            val bled = context.awaitCompletion(operation.completion)
            if (bled.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out") else bleedRefused(bled.outcome())
        }
        entries.action("theatron:combat.hit-effect") { context ->
            val config = context.configuration()
            val operation = context.contracts.require(ENTITY_EFFECTS).submit(WorldEntityEffectsContract.Potion(
                requireNotNull(context.playerId), victim(context), config["effect"].asString,
                config["durationTicks"].asInt, config["amplifier"].asInt))
            if (context.awaitCompletion(operation.completion) == WorldEntityEffectsContract.Result.DISPATCHED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("combat.hit-effect-refused", "Hit effect could not be applied")
        }
        entries.action("theatron:combat.hit-knockback") { context ->
            val operation = context.contracts.require(ENTITY_EFFECTS).submit(WorldEntityEffectsContract.Knockback(
                requireNotNull(context.playerId), victim(context), decimal(context.configuration(), "strength")))
            if (context.awaitCompletion(operation.completion) == WorldEntityEffectsContract.Result.DISPATCHED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("combat.hit-knockback-refused", "Hit knockback could not be applied")
        }
        entries.action("theatron:combat.combo") { context ->
            val config = context.configuration()
            val raw = (context.values.getValue("theatron:combat.victim") as EntryValue.StringValue).value
            val victim = runCatching { UUID.fromString(raw) }.getOrNull()?.takeIf { it.toString() == raw }
                ?: return@action comboRefused(AbilityOutcome.NO_ELIGIBLE_TARGET)
            // A blocked or fully absorbed hit dealt nothing and never advances a combo.
            if (!(binary64(context.values.getValue("theatron:combat.damage")) > 0)) return@action comboRefused(AbilityOutcome.NO_ELIGIBLE_TARGET)
            val item = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val operation = context.contracts.require(COMBOS).combo(ItemComboContract.Request(requireNotNull(context.playerId), item,
                victim, config["hits"].asInt, config["window"].asInt, decimal(config, "horizontal"), decimal(config, "vertical"),
                "theatron:combat.combo"))
            val counted = context.awaitCompletion(operation.completion)
            if (counted.outcome() != AbilityOutcome.APPLIED) comboRefused(counted.outcome())
            else ExecutionOutcome.Completed(if (counted.finished()) "finished" else "out",
                mapOf("theatron:combat.combo-count" to EntryValue.IntegerValue(counted.count().toLong())))
        }
        entries.action("theatron:combat.lightning") { context ->
            val config = context.configuration()
            val operation = context.contracts.require(LIGHTNING).strike(WorldLightningContract.Strike(requireNotNull(context.playerId),
                config["range"].asInt, config["strikes"].asInt, BigDecimal(config["spread"].asString).toDouble(),
                config["mode"].asString == "damaging", "theatron:combat.lightning"))
            val struck = context.awaitCompletion(operation.completion)
            // Some strikes standing is still lightning; the count says how many.
            if (struck.outcome() == AbilityOutcome.APPLIED || struck.outcome() == AbilityOutcome.PARTIAL)
                ExecutionOutcome.Completed("out", mapOf("theatron:combat.strikes" to EntryValue.IntegerValue(struck.landed().toLong())))
            else ExecutionOutcome.Failed("combat.lightning-${struck.outcome().code()}", "Lightning did not strike: ${struck.outcome().code()}")
        }
        // Selection and every hit are one World operation: the action claims exactly one.
        entries.action(FILTERED_CONE) { context ->
            val configuration = context.configuration()
            val excludedRaw = (context.values["theatron:combat.excluded-target"] as? EntryValue.StringValue)?.value
            val excluded = excludedRaw?.let { runCatching { UUID.fromString(it) }.getOrNull() }
                ?.takeIf { it.toString() == excludedRaw }
            val strike = WorldEntityStrikesContract.Strike(requireNotNull(context.playerId), cone(configuration),
                configuration["maxTargets"].asInt, decimal(configuration, "damage"), FILTERED_CONE)
            val operation = context.contracts.require(FILTERED_STRIKES).strike(WorldEntityFilteredStrikesContract.Request(strike,
                java.util.Optional.ofNullable(excluded)))
            struck("combat.filtered-cone", context.awaitCompletion(operation.completion))
        }
        entries.condition("theatron:combat.cone-targets") { context ->
            context.reads.require(TARGETS).select(WorldEntityTargetsContract.Selection(requireNotNull(context.playerId),
                cone(context.configuration()), 1)).isNotEmpty()
        }
        // Holding costs nothing: the charge is Content's, and nothing is paid until a release succeeds.
        entries.action("theatron:combat.thrust-charge") { context ->
            val configuration = context.configuration()
            val source = context.observedSource() ?: return@action ExecutionOutcome.Failed("combat.thrust-charge-stale",
                "A current physical Item observation is required")
            val operation = context.contracts.require(THRUSTS).charge(ItemThrustContract.Charge(requireNotNull(context.playerId),
                item(configuration), source, configuration["chargeTicks"].asInt, decimal(configuration, "minimumCharge"),
                configuration["maximumHold"].asInt))
            val charged = context.awaitCompletion(operation.completion)
            if (charged.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("combat.thrust-charge-${charged.outcome().code()}", charged.detail())
        }
        // A release that cancels fails the path, so the costs a program places after it are never paid.
        entries.action("theatron:combat.thrust-release") { context ->
            val source = context.observedSource() ?: return@action ExecutionOutcome.Failed("combat.thrust-release-stale",
                "A current physical Item observation is required")
            val operation = context.contracts.require(THRUSTS).release(ItemThrustContract.Release(requireNotNull(context.playerId),
                item(context.configuration()), source))
            val released = context.awaitCompletion(operation.completion)
            if (released.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out", mapOf("theatron:combat.charge" to
                EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(released.charge().asDouble).toJson())))
            else ExecutionOutcome.Failed("combat.thrust-release-${released.outcome().code()}", released.detail())
        }
        // Selection, every hit and every push are one World operation, scaled by the released charge.
        entries.action(THRUST) { context ->
            val configuration = context.configuration()
            val charge = (context.values.getValue("theatron:combat.charge") as EntryValue.StructuredValue).let {
                require(it.typeId == Binary64Value.TYPE_ID) { "Binary64 charge required" }
                Binary64Value.fromJson(it.value.asJsonObject).value()
            }
            // Outside 0–1 it is no release's charge; nothing is claimed.
            if (!(charge >= 0.0 && charge <= 1.0))
                return@action ExecutionOutcome.Failed("combat.thrust-failed", "The connected charge must be between 0 and 1")
            val strike = WorldEntityStrikesContract.Strike(requireNotNull(context.playerId),
                EntityTargetShape.Line(decimal(configuration, "range"), decimal(configuration, "radius")), configuration["maxTargets"].asInt,
                scaled(configuration, "minimumDamage", "damage", charge), THRUST, scaled(configuration, "minimumKnockback", "knockback", charge))
            val dashSpeed = configuration.get("dashSpeed")?.asString?.let { BigDecimal(it).toDouble() } ?: 0.0
            val operation = context.contracts.require(DASH_STRIKES).strike(WorldEntityDashStrikesContract.Request(strike, dashSpeed * charge))
            struck("combat.thrust", context.awaitCompletion(operation.completion))
        }
        // One Content launch, which also pays its charges; the impact happens later, outside this execution, and is never refunded.
        entries.action(PROJECTILE) { context ->
            val configuration = context.configuration()
            val source = context.observedSource() ?: return@action ExecutionOutcome.Failed("combat.projectile-stale",
                "A current physical Item observation is required")
            val charges = configuration["charges"]?.takeUnless { it.isJsonNull }?.asInt ?: 0
            val operation = context.contracts.require(EXPLOSIVES).launch(ItemExplosiveContract.Launch(requireNotNull(context.playerId),
                item(configuration), source, ExplosiveProjectile.valueOf(configuration["kind"].asString.uppercase(Locale.ROOT).replace('-', '_')),
                decimal(configuration, "speed"), decimal(configuration, "power"),
                configuration["terrain"]?.takeUnless { it.isJsonNull }?.asString == "protected", charges, PROJECTILE))
            val launched = context.awaitCompletion(operation.completion)
            if (launched.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("combat.projectile-${launched.outcome().code()}", launched.detail())
        }
    }

    private companion object {
        const val FILTERED_CONE = "theatron:combat.filtered-cone"
        const val THRUST = "theatron:combat.thrust"
        const val PROJECTILE = "theatron:combat.projectile"
        val EXPLOSIVES = ContractKey(ItemExplosiveContract.CAPABILITY.id(), ItemExplosiveContract.VERSION, ItemExplosiveContract::class.java)
        val THRUSTS = ContractKey(ItemThrustContract.CAPABILITY.id(), ItemThrustContract.VERSION, ItemThrustContract::class.java)
        fun item(configuration: JsonObject) = configuration.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
        /** From the minimum at no charge to full at a full one, never outside the two. */
        fun scaled(configuration: JsonObject, minimum: String, full: String, charge: Double): Double {
            val low = decimal(configuration, minimum); val high = decimal(configuration, full)
            return (low + (high - low) * charge).coerceIn(low, high)
        }
        /** Some of the targets is still a strike: partial continues like applied, with what landed. */
        fun struck(entry: String, struck: WorldEntityStrikesContract.Struck) =
            if (struck.outcome() == AbilityOutcome.APPLIED || struck.outcome() == AbilityOutcome.PARTIAL)
                ExecutionOutcome.Completed("out", mapOf(
                    "theatron:combat.hits" to EntryValue.IntegerValue(struck.applied().toLong()),
                    "theatron:combat.dealt" to EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(struck.dealt().asDouble).toJson())))
            else ExecutionOutcome.Failed("$entry-${struck.outcome().code()}", struck.detail())
        val HEALING = ContractKey(PlayerHealingContract.CAPABILITY.id(), PlayerHealingContract.VERSION, PlayerHealingContract::class.java)
        val BLEEDS = ContractKey(ItemBleedContract.CAPABILITY.id(), ItemBleedContract.VERSION, ItemBleedContract::class.java)
        val LIGHTNING = ContractKey(WorldLightningContract.CAPABILITY.id(), WorldLightningContract.VERSION, WorldLightningContract::class.java)
        val COMBOS = ContractKey(ItemComboContract.CAPABILITY.id(), ItemComboContract.VERSION, ItemComboContract::class.java)
        fun comboRefused(outcome: AbilityOutcome) =
            ExecutionOutcome.Failed("combat.combo-${outcome.code()}", "Combo did not count the hit: ${outcome.code()}")
        fun binary64(value: EntryValue) = (value as EntryValue.StructuredValue).let {
            require(it.typeId == Binary64Value.TYPE_ID) { "Binary64 hit damage required" }
            Binary64Value.fromJson(it.value.asJsonObject).value()
        }
        fun bleedRefused(outcome: AbilityOutcome) =
            ExecutionOutcome.Failed("combat.bleed-${outcome.code()}", "Bleed did not start: ${outcome.code()}")
        val DASH_STRIKES = ContractKey(WorldEntityDashStrikesContract.CAPABILITY.id(), WorldEntityDashStrikesContract.VERSION, WorldEntityDashStrikesContract::class.java)
        val FILTERED_STRIKES = ContractKey(WorldEntityFilteredStrikesContract.CAPABILITY.id(), WorldEntityFilteredStrikesContract.VERSION, WorldEntityFilteredStrikesContract::class.java)
        val TARGETS = ContractKey(WorldEntityTargetsContract.CAPABILITY.id(), WorldEntityTargetsContract.VERSION, WorldEntityTargetsContract::class.java)
        val ENTITY_EFFECTS = ContractKey(WorldEntityEffectsContract.CAPABILITY.id(), WorldEntityEffectsContract.VERSION, WorldEntityEffectsContract::class.java)
        fun victim(context: EvaluationContext): UUID {
            val raw = (context.values.getValue("theatron:combat.victim") as EntryValue.StringValue).value
            return UUID.fromString(raw).also { require(it.toString() == raw) { "Canonical victim UUID required" } }
        }
        fun decimal(configuration: JsonObject, key: String) = BigDecimal(configuration[key].asString).toDouble()
        fun cone(configuration: JsonObject) = EntityTargetShape.Cone(decimal(configuration, "range"), decimal(configuration, "angle"))
        fun refused(outcome: AbilityOutcome) =
            ExecutionOutcome.Failed("combat.lifeleech-${outcome.code()}", "Lifeleech did not heal: ${outcome.code()}")
    }
}

/** The admitted physical source the owning Item event carried; absent or noncanonical means none. */
private fun EvaluationContext.observedSource(): UUID? {
    val details = (values.getValue("theatron:combat.details") as EntryValue.StructuredValue).value.asJsonObject
    val raw = details.get("sourceId")?.asString
    return raw?.let { runCatching { UUID.fromString(it) }.getOrNull() }?.takeIf { it.toString() == raw }
}
