package com.apeyron.theatron.packcompiler;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.TypeAdapter;
import com.google.gson.TypeAdapterFactory;
import com.google.gson.annotations.JsonAdapter;
import com.google.gson.annotations.SerializedName;
import com.google.gson.reflect.TypeToken;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonWriter;
import java.io.IOException;
import java.util.List;

/**
 * The Bedrock half of a build (shared-types `ResourcePackBedrockOutput`): the pack's hashes, one outcome per Custom Item
 * ordered by key, the failure that left the build without a Bedrock Pack, and the conversion of the server's uploaded pack.
 * `pack` and `failure` are written even when null, as the TypeScript contract types them; `conversion` only when the
 * build has an uploaded pack.
 */
@JsonAdapter(BedrockOutput.NullsWritten.class)
record BedrockOutput(Pack pack, List<Item> items, String failure, Conversion conversion) {
    static final String MAPPED = "mapped";
    static final String MAPPED_WITH_DIFFERENCES = "mapped-with-differences";
    static final String SKIPPED = "skipped";
    /** shared-types `BEDROCK_CONVERSION_SKIPPED_LIST_LIMIT`. */
    static final int SKIPPED_LIST_LIMIT = 500;
    private static final int MAX_FAILURE_CHARACTERS = 512;

    record Pack(String sha256, long sizeBytes, String uuid, List<Integer> version, String mappingsSha256,
                long mappingsSizeBytes) {}

    record Item(String key, String outcome, List<String> reasons) {}

    /** shared-types `ResourcePackBedrockConversion`: `skipped` sorted by path and capped, `skippedCount` counts them all. */
    record Conversion(Converted converted, List<Skipped> skipped, int skippedCount, String failure) {
        static Conversion failed(String failure) {
            return new Conversion(new Converted(0, 0, 0, 0), List.of(), 0, failure);
        }
    }

    record Converted(int textures, int sounds, int glyphs, int flipbooks) {}

    /** A file of the uploaded pack that did not reach Bedrock. */
    record Skipped(String path, SkipReason reason) {}

    /** shared-types `BEDROCK_CONVERSION_SKIP_REASONS`, in its order. */
    enum SkipReason {
        @SerializedName("shader") SHADER,
        @SerializedName("custom-gui") CUSTOM_GUI,
        @SerializedName("non-default-font") NON_DEFAULT_FONT,
        @SerializedName("texture-only-model") TEXTURE_ONLY_MODEL,
        @SerializedName("animated-item-texture") ANIMATED_ITEM_TEXTURE,
        @SerializedName("unreadable") UNREADABLE,
        @SerializedName("other") OTHER
    }

    BedrockOutput(Pack pack, List<Item> items, String failure) {
        this(pack, items, failure, null);
    }

    static BedrockOutput failed(String failure) {
        return failed(failure, null);
    }

    static BedrockOutput failed(String failure, Conversion conversion) {
        return new BedrockOutput(null, List.of(), failure, conversion);
    }

    /** `prefix` and what `cause` says, or its class when it says nothing, cut to the length a failure may have. */
    static String failure(String prefix, Throwable cause) {
        String failure = prefix + (cause.getMessage() == null ? cause.getClass().getSimpleName() : cause.getMessage());
        return failure.length() > MAX_FAILURE_CHARACTERS ? failure.substring(0, MAX_FAILURE_CHARACTERS) : failure;
    }

    static final class NullsWritten implements TypeAdapterFactory {
        @Override
        public <T> TypeAdapter<T> create(Gson gson, TypeToken<T> type) {
            TypeAdapter<T> delegate = gson.getDelegateAdapter(this, type);
            TypeAdapter<JsonElement> elements = gson.getAdapter(JsonElement.class);
            return new TypeAdapter<>() {
                @Override
                public void write(JsonWriter out, T value) throws IOException {
                    // An absent Bedrock half keeps the writer's own rule, so a Java-only result has no `bedrock` field.
                    if (value == null) {
                        out.nullValue();
                        return;
                    }
                    // A tree keeps every null; only an absent conversion is left out.
                    JsonObject tree = delegate.toJsonTree(value).getAsJsonObject();
                    if (tree.get("conversion").isJsonNull()) tree.remove("conversion");
                    boolean serializeNulls = out.getSerializeNulls();
                    out.setSerializeNulls(true);
                    try {
                        elements.write(out, tree);
                    } finally {
                        out.setSerializeNulls(serializeNulls);
                    }
                }

                @Override
                public T read(JsonReader in) throws IOException {
                    return delegate.read(in);
                }
            };
        }
    }
}
