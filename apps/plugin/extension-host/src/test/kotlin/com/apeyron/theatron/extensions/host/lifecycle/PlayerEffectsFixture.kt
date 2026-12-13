package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.player.PlayerEffectsContract
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation

internal fun ModuleBindings.providePlayerEffects(submit: (PlayerEffectsContract.Request) -> EffectOperation<PlayerEffectsContract.Result> = { error("This scenario must not apply player effects") }) {
    provide(ContractKey(PlayerEffectsContract.CAPABILITY.id(), PlayerEffectsContract.VERSION, PlayerEffectsContract::class.java), PlayerEffectsContract(submit))
}
