package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.ContractVersion
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest
import java.util.UUID

/** Shared by all contract handles in one action; even a failed invocation consumes the attempt. */
internal class EffectAdmission(
    private val contract: ContractVersion,
    private val playerId: UUID?,
    private val submitted: (UUID) -> Unit,
) {
    private var attempted = false

    fun claim(key: ContractKey<*>, arguments: Array<out Any?>?) {
        require(key.id == contract.id && key.version == contract.version) { "Effect contract does not match the action declaration" }
        require(arguments?.size == 1 && arguments[0] is EffectRequest) { "An immutable typed effect request is required" }
        require((arguments[0] as EffectRequest).playerId() == playerId) { "Effect request belongs to another player" }
        check(!attempted) { "An at-most-once action cannot submit another operation" }
        attempted = true
    }

    fun submitted(id: UUID) = submitted.invoke(id)
}
