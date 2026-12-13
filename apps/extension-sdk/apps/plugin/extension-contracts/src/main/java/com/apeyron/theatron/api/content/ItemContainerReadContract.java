package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;

import java.util.OptionalLong;
import java.util.UUID;

/**
 * The read side of {@link ItemContainerContract}. Effect contracts may only carry typed requests, so
 * the revision a move must present is read here.
 */
public interface ItemContainerReadContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemContainerReadContract> CAPABILITY =
        new Capability<>("theatron:item-container-queries", ItemContainerReadContract.class);

    /**
     * The revision a move against this player's open container must present. Empty while no container
     * view is open. Every committed change to the view, native or requested, moves it on, so a value is
     * good for the next move only.
     */
    OptionalLong containerRevision(UUID playerId);
}
