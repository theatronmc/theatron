package com.apeyron.theatron.api.gesture;

import com.apeyron.theatron.api.Capability;

/** Provider-neutral gesture playback port. It deliberately exposes no provider transport types. */
public interface GestureProvider {
    Capability<GestureProvider> CAPABILITY = new Capability<>("gesture", GestureProvider.class);

    GestureOutcome request(GestureRequest request);
}
