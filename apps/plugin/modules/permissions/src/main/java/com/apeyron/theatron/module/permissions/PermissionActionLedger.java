package com.apeyron.theatron.module.permissions;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.HashSet;
import java.util.Set;

final class PermissionActionLedger {
    private static final int MAX_RESULTS = 4096;
    private final File file;
    private JsonObject results;
    private final Set<String> inFlight = new HashSet<>();

    PermissionActionLedger(File file) { this.file = file; this.results = read(file); }
    synchronized JsonObject get(String id) { return results.has(id) ? results.getAsJsonObject(id).deepCopy() : null; }
    synchronized Claim claim(String id) {
        JsonObject completed = get(id);
        if (completed != null) return new Claim(false, completed);
        return new Claim(inFlight.add(id), null);
    }
    synchronized void put(String id, JsonObject result) throws Exception {
        if (results.size() >= MAX_RESULTS && !results.has(id)) results.remove(results.keySet().iterator().next());
        results.add(id, result.deepCopy());
        inFlight.remove(id);
        file.getParentFile().mkdirs();
        File replacement = new File(file.getParentFile(), file.getName() + ".tmp");
        Files.writeString(replacement.toPath(), results.toString(), StandardCharsets.UTF_8);
        Files.move(replacement.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
    private static JsonObject read(File file) {
        try { return file.isFile() ? JsonParser.parseString(Files.readString(file.toPath())).getAsJsonObject() : new JsonObject(); }
        catch (Exception ignored) { return new JsonObject(); }
    }

    record Claim(boolean acquired, JsonObject completed) {}
}
