package com.apeyron.theatron.extensions.npc

import com.apeyron.theatron.api.npc.NpcEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

class NpcBlueprint : ExtensionBlueprint {
    override val runtimeClass = NpcRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:npc", "2.0.1", target) {
        module(NpcEffectsContract.CAPABILITY.id(), NpcEffectsContract.VERSION)
        for ((id, label) in listOf("presence" to "Show or hide an NPC", "rename" to "Rename an NPC", "movement" to "Move an NPC", "teleport" to "Teleport an NPC", "teleport-point" to "Teleport an NPC to a map point", "animation" to "Animate an NPC", "combat" to "NPC combat")) {
            entry("theatron:npc.$id", "action", label, NpcEffectsContract.CAPABILITY.id()) {
                effect("at-most-once"); reference("npc", "NPC", NpcEffectsContract.NPC_KIND, required = false)
                consumes("theatron:npc.target", "reference", NpcEffectsContract.NPC_KIND)
                port("npc", "input", "value", "reference", context = "theatron:npc.target", target = NpcEffectsContract.NPC_KIND, literalField = "npc", label = "NPC")
                when (id) {
                    "presence" -> enumChoice("operation", "Visibility", linkedMapOf("show" to "Show", "hide" to "Hide"), "show")
                    "rename" -> {
                        text("name", "Name", 64, required = false); consumes("theatron:npc.name", "string")
                        port("name", "input", "value", "string", context = "theatron:npc.name", literalField = "name", label = "Name")
                    }
                    "movement" -> enumChoice("operation", "Movement", linkedMapOf("reach-player" to "Reach player", "follow-player" to "Follow player", "stop" to "Stop"), "reach-player")
                    "teleport" -> {
                        consumes("theatron:npc.destination", "structured", WorldLocation.TYPE_ID, WorldLocation.schema())
                        port("destination", "input", "value", "structured", context = "theatron:npc.destination", target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = "Destination")
                    }
                    "teleport-point" -> reference("point", "Destination", "theatron:world-point")
                    "animation" -> enumChoice("operation", "Animation", linkedMapOf("swing-main" to "Swing main hand", "swing-offhand" to "Swing off hand", "hurt-reaction" to "Hurt reaction", "crouch" to "Crouch", "stand" to "Stand", "sleep" to "Sleep", "wake" to "Wake", "jump" to "Jump"), "swing-main")
                    "combat" -> enumChoice("operation", "Combat", linkedMapOf("attack-player" to "Attack player", "stop" to "Stop"), "attack-player")
                }
                if (id == "movement" || id == "combat") {
                    val key = if (id == "movement") "stopDistance" else "chaseDistance"
                    decimal(key, if (id == "movement") "Following distance" else "Chase distance", required = false)
                    consumes("theatron:npc.distance", "decimal")
                    port("distance", "input", "value", "decimal", context = "theatron:npc.distance", literalField = key, label = "Distance")
                }
                port("in", "input", label = label); port("out", "output", label = "Accepted")
            }
        }
    }
}
