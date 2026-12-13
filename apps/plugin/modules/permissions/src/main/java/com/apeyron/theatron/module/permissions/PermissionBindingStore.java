package com.apeyron.theatron.module.permissions;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

final class PermissionBindingStore {
    private final File file;
    private Map<String, String> roles = Map.of();
    private Map<String, String> tracks = Map.of();
    private String deploymentId;
    private String providerFingerprint;
    private Map<String, String> preparedRoles = Map.of();
    private Map<String, String> preparedTracks = Map.of();
    private String preparedDeploymentId;
    private String preparedProviderFingerprint;

    PermissionBindingStore() { this.file = null; }
    PermissionBindingStore(File file) { this.file = file; restore(read(file)); }

    synchronized void markApplied(JsonObject desired, String deploymentId, String providerFingerprint) throws Exception {
        preparedRoles = bindings(desired, "roles");
        preparedTracks = bindings(desired, "tracks");
        preparedDeploymentId = deploymentId;
        preparedProviderFingerprint = providerFingerprint;
        persist();
    }

    synchronized void promoteApplied(JsonObject desired, String deploymentId, String providerFingerprint) throws Exception {
        roles = bindings(desired, "roles");
        tracks = bindings(desired, "tracks");
        this.deploymentId = deploymentId;
        this.providerFingerprint = providerFingerprint;
        preparedRoles = Map.of();
        preparedTracks = Map.of();
        preparedDeploymentId = null;
        preparedProviderFingerprint = null;
        persist();
    }

    synchronized String role(String id) { return roles.get(id); }
    synchronized Set<String> roleIdsForProviderKeys(Set<String> providerKeys) {
        java.util.LinkedHashSet<String> result = new java.util.LinkedHashSet<>();
        roles.forEach((roleId, providerKey) -> {
            if (providerKeys.contains(providerKey)) result.add(roleId);
        });
        return Set.copyOf(result);
    }
    synchronized String track(String id) { return tracks.get(id); }
    synchronized String deploymentId() { return deploymentId; }
    synchronized JsonObject snapshot() {
        JsonObject out = new JsonObject();
        JsonObject roleValues = new JsonObject(); roles.forEach(roleValues::addProperty);
        JsonObject trackValues = new JsonObject(); tracks.forEach(trackValues::addProperty);
        out.add("roles", roleValues); out.add("tracks", trackValues);
        if (deploymentId != null) out.addProperty("deploymentId", deploymentId);
        if (providerFingerprint != null) out.addProperty("providerFingerprint", providerFingerprint);
        if (preparedDeploymentId != null) {
            JsonObject prepared = new JsonObject();
            JsonObject preparedRoleValues = new JsonObject(); preparedRoles.forEach(preparedRoleValues::addProperty);
            JsonObject preparedTrackValues = new JsonObject(); preparedTracks.forEach(preparedTrackValues::addProperty);
            prepared.add("roles", preparedRoleValues); prepared.add("tracks", preparedTrackValues);
            prepared.addProperty("deploymentId", preparedDeploymentId);
            prepared.addProperty("providerFingerprint", preparedProviderFingerprint);
            out.add("prepared", prepared);
        }
        return out;
    }
    synchronized void restore(JsonObject before) {
        roles = before.has("roles") ? objectMap(before.getAsJsonObject("roles")) : Map.of();
        tracks = before.has("tracks") ? objectMap(before.getAsJsonObject("tracks")) : Map.of();
        deploymentId = string(before, "deploymentId");
        providerFingerprint = string(before, "providerFingerprint");
        JsonObject prepared = before.has("prepared") && before.get("prepared").isJsonObject()
            ? before.getAsJsonObject("prepared") : new JsonObject();
        preparedRoles = prepared.has("roles") ? objectMap(prepared.getAsJsonObject("roles")) : Map.of();
        preparedTracks = prepared.has("tracks") ? objectMap(prepared.getAsJsonObject("tracks")) : Map.of();
        preparedDeploymentId = string(prepared, "deploymentId");
        preparedProviderFingerprint = string(prepared, "providerFingerprint");
    }
    synchronized void restoreAndPersist(JsonObject before) throws Exception {
        restore(before);
        persist();
    }
    synchronized boolean isApplied(String deploymentId, String fingerprint, JsonObject desired) {
        Map<String, String> desiredRoles = bindings(desired, "roles");
        Map<String, String> desiredTracks = bindings(desired, "tracks");
        boolean active = deploymentId.equals(this.deploymentId) && fingerprint.equals(providerFingerprint)
            && roles.equals(desiredRoles) && tracks.equals(desiredTracks);
        boolean prepared = deploymentId.equals(preparedDeploymentId) && fingerprint.equals(preparedProviderFingerprint)
            && preparedRoles.equals(desiredRoles) && preparedTracks.equals(desiredTracks);
        return active || prepared;
    }

    private static Map<String, String> bindings(JsonObject desired, String key) {
        Map<String, String> out = new LinkedHashMap<>();
        for (JsonElement item : desired.getAsJsonArray(key)) {
            JsonObject value = item.getAsJsonObject(); out.put(value.get("id").getAsString(), value.get("providerKey").getAsString());
        }
        return Map.copyOf(out);
    }
    private static Map<String, String> objectMap(JsonObject object) {
        Map<String, String> out = new LinkedHashMap<>(); object.entrySet().forEach(entry -> out.put(entry.getKey(), entry.getValue().getAsString())); return Map.copyOf(out);
    }
    private void persist() throws Exception {
        if (file == null) return;
        file.getParentFile().mkdirs();
        File replacement = new File(file.getParentFile(), file.getName() + ".tmp");
        Files.writeString(replacement.toPath(), snapshot().toString(), StandardCharsets.UTF_8);
        Files.move(replacement.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
    private static JsonObject read(File file) {
        try { return file.isFile() ? JsonParser.parseString(Files.readString(file.toPath())).getAsJsonObject() : new JsonObject(); }
        catch (Exception ignored) { return new JsonObject(); }
    }
    private static String string(JsonObject object, String key) {
        return object.has(key) && object.get(key).isJsonPrimitive() ? object.get(key).getAsString() : null;
    }
}
