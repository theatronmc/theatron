package com.apeyron.theatron.module.gesture;

import com.github.retrooper.packetevents.protocol.entity.data.EntityDataType;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataTypes;
import java.util.List;

/** Player watcher indices 15–20 once Avatar sits between LivingEntity and Player: Avatar 15–16, Player 17–20. */
final class PlayerWatcherLayout {
    private PlayerWatcherLayout() {}

    static final List<EntityDataType<?>> PLAYER_FIELDS = List.of(
        EntityDataTypes.HUMANOID_ARM,  // 15 main hand
        EntityDataTypes.BYTE,          // 16 skin layers
        EntityDataTypes.FLOAT,         // 17 absorption
        EntityDataTypes.INT,           // 18 score
        EntityDataTypes.OPTIONAL_INT,  // 19 left shoulder parrot variant
        EntityDataTypes.OPTIONAL_INT); // 20 right shoulder parrot variant
}
