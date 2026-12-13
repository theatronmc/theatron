package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonObject;
import java.util.List;

/** What the Java half compiled of one Custom Item: the sources the Bedrock Pack is generated from (ADR-0152 §1). */
record CompiledItem(
    String key,
    String presentationKey,
    String material,
    String name,
    JsonObject dataComponents,
    Model base,
    List<VariantModel> variants
) {
    /**
     * A model as the Java pack holds it, with its texture layers in layer order: a cuboid face names its texture
     * `#layerN` (the Nth layer), a 2D model's `layerN` names a layer's reference.
     */
    record Model(JsonObject json, List<Layer> layers) {
        boolean cuboid() {
            return json.has("elements");
        }

        Layer layer(String reference) {
            for (Layer layer : layers) if (layer.reference().equals(reference)) return layer;
            return null;
        }
    }

    record Layer(String reference, byte[] png) {}

    record VariantModel(ItemVariants.Variant variant, Model model) {}
}
