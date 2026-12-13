package com.apeyron.theatron.api.region;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;

/** Synchronous, memory-only queries against Regions' active authored projection. */
public interface RegionReadContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    String REGION_KIND = "theatron:region";
    Capability<RegionReadContract> CAPABILITY = new Capability<>("theatron:region-queries", RegionReadContract.class);

    /** Unknown regions/worlds are unavailable errors; false means a valid position outside a valid region. */
    boolean contains(RuntimeResourceReference region, BlockPosition position);
}
