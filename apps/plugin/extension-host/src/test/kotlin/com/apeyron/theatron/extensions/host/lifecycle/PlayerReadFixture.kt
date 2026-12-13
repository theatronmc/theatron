package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.player.PlayerReadContract
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey

internal fun ModuleBindings.provideUnusedPlayerReads() {
    provide(ContractKey(PlayerReadContract.CAPABILITY.id(), PlayerReadContract.VERSION, PlayerReadContract::class.java),
        object : PlayerReadContract {
            override fun hasPermission(playerId: java.util.UUID, permission: String): Boolean = error("This scenario must not read player permissions")
            override fun health(playerId: java.util.UUID): Double = error("This scenario must not read player health")
            override fun name(playerId: java.util.UUID): String = error("This scenario must not read player names")
        })
}
