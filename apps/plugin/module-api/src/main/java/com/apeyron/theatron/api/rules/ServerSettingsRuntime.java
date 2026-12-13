package com.apeyron.theatron.api.rules;

import com.apeyron.theatron.api.Capability;
import com.google.gson.JsonObject;

public interface ServerSettingsRuntime {
    Capability<ServerSettingsRuntime> CAPABILITY =
        new Capability<>("theatron:server-settings", ServerSettingsRuntime.class);

    void replace(JsonObject settings);

    JsonObject snapshot();
}
