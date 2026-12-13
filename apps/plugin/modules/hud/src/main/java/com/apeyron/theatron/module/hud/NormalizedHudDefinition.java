package com.apeyron.theatron.module.hud;

import com.google.gson.JsonObject;

record NormalizedHudDefinition(
    String key,
    String presentationInputHash,
    String presentationKey,
    String fontKey,
    JsonObject body
) {
    NormalizedHudDefinition {
        body = body.deepCopy();
    }

    @Override
    public JsonObject body() {
        return body.deepCopy();
    }
}
