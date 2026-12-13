package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonObject;

/** One `display` context of a Java model; what the model leaves out is Java's identity. */
record DisplayTransform(double[] rotation, double[] translation, double[] scale) {
    static boolean declared(JsonObject model, String context) {
        return model.has("display") && model.getAsJsonObject("display").has(context);
    }

    static DisplayTransform of(JsonObject model, String context) {
        JsonObject transform = declared(model, context) ? model.getAsJsonObject("display").getAsJsonObject(context) : new JsonObject();
        return new DisplayTransform(Json.vector(transform, "rotation", 0), Json.vector(transform, "translation", 0),
            Json.vector(transform, "scale", 1));
    }
}
