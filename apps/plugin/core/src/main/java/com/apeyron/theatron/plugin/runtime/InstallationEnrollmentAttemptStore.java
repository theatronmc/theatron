package com.apeyron.theatron.plugin.runtime;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.file.Path;
import java.util.Optional;

public final class InstallationEnrollmentAttemptStore {
    private static final Gson GSON = new Gson();
    private final PrivateJsonFile file;

    public InstallationEnrollmentAttemptStore(Path file) {
        this.file = new PrivateJsonFile(file);
    }

    public Optional<InstallationEnrollmentAttempt> load() {
        try {
            String content = file.read().orElse(null);
            if (content == null) return Optional.empty();
            JsonObject json = JsonParser.parseString(content).getAsJsonObject();
            return Optional.of(new InstallationEnrollmentAttempt(
                string(json, "requestId"),
                string(json, "enrollmentToken"),
                string(json, "proofPublicKeyPem"),
                string(json, "proofPrivateKeyPem"),
                string(json, "wrappingPublicKeyPem"),
                string(json, "wrappingPrivateKeyPem")));
        } catch (IOException | RuntimeException unreadable) {
            return Optional.empty();
        }
    }

    public boolean exists() {
        return file.exists();
    }

    public InstallationEnrollmentAttempt loadRequired() throws IOException {
        try {
            String content = file.read().orElseThrow(() -> new IOException("Pending enrollment is missing."));
            JsonObject json = JsonParser.parseString(content).getAsJsonObject();
            return new InstallationEnrollmentAttempt(
                string(json, "requestId"),
                string(json, "enrollmentToken"),
                string(json, "proofPublicKeyPem"),
                string(json, "proofPrivateKeyPem"),
                string(json, "wrappingPublicKeyPem"),
                string(json, "wrappingPrivateKeyPem"));
        } catch (RuntimeException error) {
            throw new IOException("Pending enrollment is unreadable.", error);
        }
    }

    public void save(InstallationEnrollmentAttempt attempt) throws IOException {
        file.write(GSON.toJson(attempt));
    }

    public void delete() throws IOException {
        file.delete();
    }

    private static String string(JsonObject json, String field) {
        var value = json.get(field);
        if (value == null || !value.isJsonPrimitive() || value.getAsString().isBlank()) {
            throw new IllegalStateException("Pending enrollment is missing " + field + ".");
        }
        return value.getAsString();
    }
}
