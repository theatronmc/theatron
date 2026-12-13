package com.apeyron.theatron.module.bedrock;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;

/**
 * Which Set runs, which one waits for a restart, and whether new Bedrock Items do, kept in
 * {@code module-data/bedrock/state.json} because the kernel knows jars, not Sets. A staged Set becomes
 * the running one at the next boot: its jars were placed or staged before that restart, and Paper
 * applies both at startup. Waiting Items are not stored: the boot that would read them is the restart
 * that loads them into Geyser.
 */
record BedrockState(BedrockSection running, BedrockSection staged, boolean itemsWaiting) {
    static final BedrockState EMPTY = new BedrockState(null, null, false);

    /** One thing that waits for the next restart; the restart prompt names each. */
    sealed interface Pending permits StagedSet, NewItems {}

    /** A Set whose jars apply at the restart (ADR-0147 §8). */
    record StagedSet(BedrockSection set) implements Pending {}

    /** Mappings Geyser has not read yet: it registers Bedrock items only when it starts (ADR-0152 §3). */
    record NewItems() implements Pending {}

    List<Pending> pending() {
        List<Pending> pending = new ArrayList<>();
        if (staged != null) pending.add(new StagedSet(staged));
        if (itemsWaiting) pending.add(new NewItems());
        return List.copyOf(pending);
    }

    /** What this boot runs: the Set staged before the restart, else the one that already ran. */
    BedrockState boot() {
        return new BedrockState(staged == null ? running : staged, null, false);
    }

    /**
     * A plan the kernel committed. A Set whose jars wait for a restart is staged; one that needed
     * none (every member already running, e.g. newer adopted builds) runs now.
     */
    BedrockState committed(BedrockSection section, boolean restartPending) {
        if (section == null) return new BedrockState(running, null, itemsWaiting);
        if (running != null && running.setId().equals(section.setId())) return new BedrockState(running, null, itemsWaiting);
        return restartPending ? new BedrockState(running, section, itemsWaiting) : new BedrockState(section, null, itemsWaiting);
    }

    /** Geyser's mappings file changed while Geyser ran. */
    BedrockState itemsChanged() {
        return new BedrockState(running, staged, true);
    }

    static BedrockState read(Path file) {
        if (!Files.isRegularFile(file)) return EMPTY;
        try {
            JsonObject json = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8)).getAsJsonObject();
            return new BedrockState(section(json, "running"), section(json, "staged"), false);
        } catch (Exception unreadable) {
            return EMPTY;
        }
    }

    void write(Path file) throws IOException {
        JsonObject json = new JsonObject();
        if (running != null) json.add("running", running.toJson());
        if (staged != null) json.add("staged", staged.toJson());
        Files.createDirectories(file.getParent());
        Path part = file.resolveSibling(file.getFileName() + ".part");
        Files.writeString(part, json.toString(), StandardCharsets.UTF_8);
        try {
            Files.move(part, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException ignored) {
            Files.move(part, file, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static BedrockSection section(JsonObject json, String field) {
        return json.has(field) && json.get(field).isJsonObject()
            ? BedrockSection.parse(json.getAsJsonObject(field)) : null;
    }
}
