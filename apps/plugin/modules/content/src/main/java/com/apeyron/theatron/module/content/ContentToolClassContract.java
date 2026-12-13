package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;

import java.util.Set;

import static com.apeyron.theatron.module.content.ContentContractValues.*;

/** Runtime-contract validation for {@code theatron:tool-class}. */
final class ContentToolClassContract {
    private ContentToolClassContract() {}

    static void validate(RuntimeResourceView resource, JsonObject config, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, config, path, Set.of("classKey"));
        String classKey = namespaced(resource, path + ".classKey",
            string(resource, config, "classKey", path + ".classKey", ToolClassCapability.MAX_LENGTH));
        if (classKey.startsWith("minecraft:")) {
            throw invalid(resource, path + ".classKey", "tool class key cannot use the minecraft namespace");
        }
    }
}
