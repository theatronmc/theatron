package com.apeyron.theatron.module.content;

import java.util.UUID;

/** A container withdrawn from gameplay: invalid on disk, or presented by two physical instances. */
final class ContentBackpackConflict extends IllegalStateException {
    private final UUID backpackId;

    ContentBackpackConflict(UUID backpackId) {
        super("backpack " + backpackId + " is quarantined");
        this.backpackId = backpackId;
    }

    UUID backpackId() {
        return backpackId;
    }
}
