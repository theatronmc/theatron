package com.apeyron.theatron.module.gesture;

import com.github.retrooper.packetevents.protocol.entity.data.EntityDataType;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataTypes;
import java.util.List;

/** Player watcher indices 15–20 before Avatar existed (Paper 1.21.4–1.21.8): all six belong to Player. */
final class PlayerWatcherLayout {
    private PlayerWatcherLayout() {}

    static final List<EntityDataType<?>> PLAYER_FIELDS = List.of(
        EntityDataTypes.FLOAT,  // 15 absorption
        EntityDataTypes.INT,    // 16 score
        EntityDataTypes.BYTE,   // 17 skin layers
        EntityDataTypes.BYTE,   // 18 main hand
        EntityDataTypes.NBT,    // 19 left shoulder entity
        EntityDataTypes.NBT);   // 20 right shoulder entity
}
