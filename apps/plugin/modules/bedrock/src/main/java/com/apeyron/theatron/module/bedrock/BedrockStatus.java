package com.apeyron.theatron.module.bedrock;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;

/**
 * Java mirror of {@code BedrockRuntimeStatus}, reported as {@code moduleHealth.bedrock} on
 * {@code link.hello} / {@code link.heartbeat}. Bounded, and never part of a plan hash.
 */
record BedrockStatus(
    String state,
    String setId,
    String reason,
    boolean geyserEnabled,
    boolean floodgateEnabled,
    Integer listeningPort,
    List<String> bedrockVersions,
    String javaVersion,
    Map<String, String> origins,
    CustomItems customItems
) {
    static final String ACTIVE = "active";
    static final String RESTART_PENDING = "restart-pending";
    static final String DEGRADED = "degraded";

    /**
     * @param origins project ({@code geyser}, …) → {@code installed} | {@code adopted}, for members
     *                the kernel manages
     */
    static BedrockStatus evaluate(
        BedrockState state,
        boolean geyserEnabled,
        boolean floodgateEnabled,
        Optional<ProviderApis.GeyserObservation> geyser,
        Map<String, String> origins
    ) {
        return evaluate(state, geyserEnabled, floodgateEnabled, geyser, origins, name -> true, List.of());
    }

    /**
     * @param running  whether a Paper plugin of that name is enabled; a Set is claimed as running
     *                 only while all its members are
     * @param problems conditions that degrade Bedrock Support whatever else holds (a failed Set
     *                 download, an operator's ViaVersion entry blocking Geyser)
     */
    static BedrockStatus evaluate(
        BedrockState state,
        boolean geyserEnabled,
        boolean floodgateEnabled,
        Optional<ProviderApis.GeyserObservation> geyser,
        Map<String, String> origins,
        java.util.function.Predicate<String> running,
        List<String> problems
    ) {
        String missing = state.running() == null ? null : state.running().members().stream()
            .filter(member -> !running.test(member)).findFirst().orElse(null);
        String setId = state.running() == null || missing != null ? null : state.running().setId();
        Integer port = geyser.map(ProviderApis.GeyserObservation::listeningPort).filter(p -> p > 0).orElse(null);
        List<String> versions = geyser.map(ProviderApis.GeyserObservation::bedrockVersions).orElse(null);
        String java = geyser.map(ProviderApis.GeyserObservation::javaVersion).orElse(null);
        String stateName;
        String reason = null;
        if (!problems.isEmpty()) {
            stateName = DEGRADED;
            reason = String.join("; ", problems);
            if (reason.length() > 500) reason = reason.substring(0, 500);
        } else if (missing != null) {
            stateName = DEGRADED;
            reason = "Bedrock Provider Set member " + missing + " is not running.";
        } else if (state.staged() != null) {
            stateName = RESTART_PENDING;
            reason = "Bedrock Provider Set " + state.staged().setId() + " is staged; restart the server to apply it.";
        } else if (!geyserEnabled) {
            stateName = DEGRADED;
            reason = "Geyser-Spigot is not enabled.";
        } else if (geyser.isEmpty()) {
            stateName = DEGRADED;
            reason = "Geyser is enabled but its API is unavailable.";
        } else if (port == null) {
            stateName = DEGRADED;
            reason = "Geyser is not listening for Bedrock players.";
        } else if (!floodgateEnabled) {
            stateName = DEGRADED;
            reason = "Floodgate is not enabled.";
        } else {
            stateName = ACTIVE;
        }
        return new BedrockStatus(stateName, setId, reason, geyserEnabled, floodgateEnabled, port,
            versions, java, origins, null);
    }

    /**
     * Mirror of {@code BedrockCustomItemsStatus} (ADR-0152): reported beside the state while the
     * server has a Bedrock Pack, never changing it. At most 16 problems of 300 characters.
     */
    record CustomItems(boolean restartPending, List<String> problems) {
        CustomItems {
            problems = problems.stream().filter(problem -> !problem.isBlank()).distinct().limit(16)
                .map(problem -> problem.length() > 300 ? problem.substring(0, 300) : problem).toList();
        }
    }

    BedrockStatus withCustomItems(CustomItems items) {
        return new BedrockStatus(state, setId, reason, geyserEnabled, floodgateEnabled, listeningPort,
            bedrockVersions, javaVersion, origins, items);
    }

    JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("state", state);
        if (setId != null) json.addProperty("setId", setId);
        if (reason != null) json.addProperty("reason", reason);
        json.addProperty("geyserEnabled", geyserEnabled);
        json.addProperty("floodgateEnabled", floodgateEnabled);
        if (listeningPort != null) json.addProperty("listeningPort", listeningPort);
        if (bedrockVersions != null) {
            JsonArray versions = new JsonArray();
            bedrockVersions.stream().limit(64).forEach(versions::add);
            json.add("bedrockVersions", versions);
        }
        if (javaVersion != null) json.addProperty("javaVersion", javaVersion);
        if (origins != null && !origins.isEmpty()) {
            JsonObject byProject = new JsonObject();
            new TreeMap<>(origins).forEach(byProject::addProperty);
            json.add("origins", byProject);
        }
        if (customItems != null) {
            JsonObject items = new JsonObject();
            items.addProperty("restartPending", customItems.restartPending());
            JsonArray problems = new JsonArray();
            customItems.problems().forEach(problems::add);
            items.add("problems", problems);
            json.add("customItems", items);
        }
        return json;
    }
}
