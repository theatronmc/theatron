package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Explicit Item inventory effects, distinct from the Player contract's all-or-nothing storage removal. */
public interface ItemInventoryContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemInventoryContract> CAPABILITY = new Capability<>("theatron:item-inventory", ItemInventoryContract.class);

    enum Operation { GIVE, TAKE_AVAILABLE }
    enum Result { APPLIED, PLAYER_UNAVAILABLE, ITEM_UNAVAILABLE, INVALID_MATERIAL, LIMIT }

    sealed interface Selection permits Custom, Vanilla {}
    record Custom(RuntimeResourceReference item) implements Selection {
        public Custom {
            Objects.requireNonNull(item, "item");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Typed Item required");
        }
    }
    record Vanilla(String material) implements Selection {
        public Vanilla {
            if (material == null || material.length() > 128 || !material.matches("minecraft:[a-z0-9_]+"))
                throw new IllegalArgumentException("Minecraft material key required");
        }
    }
    record Request(UUID playerId, Selection selection, int amount, Operation operation) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(selection, "selection");
            Objects.requireNonNull(operation, "operation");
            if (amount < 1 || amount > 64) throw new IllegalArgumentException("Inventory amount must be between 1 and 64");
        }
    }

    /** TAKE_AVAILABLE includes equipment/offhand, excludes custom carriers for vanilla selection, and permits zero matches. */
    EffectOperation<Result> inventory(Request request);
}
