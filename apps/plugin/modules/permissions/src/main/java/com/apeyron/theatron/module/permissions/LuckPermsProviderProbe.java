package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import net.luckperms.api.LuckPerms;

/** The bounded, read-only compatibility rehearsal for the Permissions adapter. */
final class LuckPermsProviderProbe {
    private LuckPermsProviderProbe() {}

    static ProviderProbeResult probe(LuckPerms api) {
        if (api == null) return ProviderProbeResult.failed("LuckPerms service is not registered.");
        try {
            var metadata = require(api.getPluginMetadata(), "plugin metadata");
            String apiVersion = metadata.getApiVersion();
            if (!LuckPermsCompatibility.compatible(apiVersion)) {
                return ProviderProbeResult.failed(
                    "LuckPerms API " + value(apiVersion) + " does not satisfy API 5.5 or newer within major version 5.");
            }

            var users = require(api.getUserManager(), "user manager");
            var groups = require(api.getGroupManager(), "group manager");
            var tracks = require(api.getTrackManager(), "track manager");
            var contexts = require(api.getContextManager(), "context manager");
            require(api.getPlatform(), "platform");
            var queryOptions = require(api.getQueryOptionsRegistry(), "query options registry");
            var nodeBuilders = require(api.getNodeBuilderRegistry(), "node builder registry");

            // These are the provider-owned query collections Permissions reads during snapshots.
            require(users.getLoadedUsers(), "loaded user view");
            require(groups.getLoadedGroups(), "loaded group view");
            require(tracks.getLoadedTracks(), "loaded track view");
            require(contexts.getStaticContext(), "static context");
            require(contexts.getStaticQueryOptions(), "static query options");
            require(queryOptions.defaultNonContextualOptions(), "non-contextual query options");

            // Permissions mutates through these typed builders. Asking the registered factory for
            // each builder proves the linkage without creating a group, user, track or node.
            require(nodeBuilders.forPermission(), "permission node builder");
            require(nodeBuilders.forInheritance(), "inheritance node builder");
            require(nodeBuilders.forMeta(), "meta node builder");
            require(nodeBuilders.forPrefix(), "prefix node builder");
            require(nodeBuilders.forSuffix(), "suffix node builder");
            return ProviderProbeResult.passed();
        } catch (RuntimeException | LinkageError failure) {
            String message = failure.getMessage();
            return ProviderProbeResult.failed(failure.getClass().getSimpleName()
                + (message == null || message.isBlank() ? "" : ": " + message));
        }
    }

    private static <T> T require(T value, String surface) {
        if (value == null) throw new IllegalStateException("LuckPerms " + surface + " is unavailable");
        return value;
    }

    private static String value(String value) {
        return value == null || value.isBlank() ? "unknown" : value;
    }
}
