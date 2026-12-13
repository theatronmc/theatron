package com.apeyron.theatron.module.content;

import com.google.gson.JsonObject;

record NormalizedContentItem(
    String key,
    String presentationInputHash,
    String carrierMaterial,
    String presentationKey,
    JsonObject body,
    java.util.List<ContentPlan.InteractionBinding> interactions
) {
    NormalizedContentItem {
        body = body.deepCopy();
        interactions = java.util.List.copyOf(interactions);
    }

    @Override
    public JsonObject body() {
        return body.deepCopy();
    }
}
