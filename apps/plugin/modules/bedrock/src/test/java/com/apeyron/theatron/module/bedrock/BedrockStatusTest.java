package com.apeyron.theatron.module.bedrock;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** {@code moduleHealth.bedrock} and the Set bookkeeping behind it. */
final class BedrockStatusTest {
    /** Every key of {@code BedrockRuntimeStatus} in packages/shared-types/src/bedrock.ts. */
    private static final Set<String> CONTRACT_KEYS = Set.of("state", "setId", "reason", "geyserEnabled",
        "floodgateEnabled", "listeningPort", "bedrockVersions", "javaVersion", "origins", "customItems");
    private static final Set<String> PROJECTS = Set.of("geyser", "floodgate", "viaversion", "viabackwards");

    private static final BedrockSection SET_1 = new BedrockSection("set-1", 1, "26.2",
        List.of("26.30", "26.40"), "viaversion", List.of("<1.21.4", ">26.2"));
    private static final BedrockSection SET_2 = new BedrockSection("set-2", 2, "26.2",
        List.of("26.30", "26.40", "26.51"), "viaversion", List.of("<1.21.4", ">26.2"));

    @TempDir Path folder;

    @Test
    void anActiveStatusHasTheContractsShapeAndTypes() {
        var geyser = new ProviderApis.GeyserObservation(25565, List.of("26.30", "26.40"), "26.2");

        var json = BedrockStatus.evaluate(new BedrockState(SET_1, null, false), true, true, Optional.of(geyser),
            Map.of("geyser", "installed", "floodgate", "installed", "viaversion", "adopted")).toJson();

        assertTrue(CONTRACT_KEYS.containsAll(json.keySet()), json.keySet().toString());
        assertEquals("active", json.get("state").getAsString());
        assertEquals("set-1", json.get("setId").getAsString());
        assertFalse(json.has("reason"));
        assertTrue(json.get("geyserEnabled").getAsBoolean());
        assertTrue(json.get("floodgateEnabled").getAsBoolean());
        assertEquals(25565, json.get("listeningPort").getAsInt());
        assertEquals(List.of("26.30", "26.40"), json.getAsJsonArray("bedrockVersions").asList().stream()
            .map(element -> element.getAsString()).toList());
        assertEquals("26.2", json.get("javaVersion").getAsString());
        var origins = json.getAsJsonObject("origins");
        assertTrue(PROJECTS.containsAll(origins.keySet()));
        assertEquals("adopted", origins.get("viaversion").getAsString());
        origins.entrySet().forEach(entry ->
            assertTrue(Set.of("installed", "adopted").contains(entry.getValue().getAsString())));
    }

    @Test
    void aStagedSetIsRestartPendingAndAMissingGeyserIsDegraded() {
        var staged = BedrockStatus.evaluate(new BedrockState(SET_1, SET_2, false), true, true,
            Optional.of(new ProviderApis.GeyserObservation(19132, List.of("26.30"), "26.2")), Map.of()).toJson();
        assertEquals("restart-pending", staged.get("state").getAsString());
        assertEquals("set-1", staged.get("setId").getAsString(), "the Set running now, not the staged one");
        assertTrue(staged.get("reason").getAsString().contains("set-2"));
        assertFalse(staged.has("origins"));

        var degraded = BedrockStatus.evaluate(new BedrockState(SET_1, null, false), false, true, Optional.empty(),
            Map.of()).toJson();
        assertEquals("degraded", degraded.get("state").getAsString());
        assertFalse(degraded.get("geyserEnabled").getAsBoolean());
        assertFalse(degraded.has("listeningPort"));
        assertFalse(degraded.has("bedrockVersions"));

        var noFloodgate = BedrockStatus.evaluate(new BedrockState(SET_1, null, false), true, false,
            Optional.of(new ProviderApis.GeyserObservation(19132, List.of("26.30"), "26.2")), Map.of()).toJson();
        assertEquals("degraded", noFloodgate.get("state").getAsString());
    }

    @Test
    void aSetStagedBeforeARestartRunsAfterIt() throws Exception {
        var first = BedrockState.EMPTY.committed(SET_1, true);
        assertEquals(new BedrockState(null, SET_1, false), first);
        assertEquals(new BedrockState(SET_1, null, false), first.boot());
        // The same Set again (a reconnect) stages nothing; a newer one waits for the next restart.
        assertEquals(new BedrockState(SET_1, null, false), first.boot().committed(SET_1, false));
        assertEquals(new BedrockState(SET_1, SET_2, false), first.boot().committed(SET_2, true));
        // A Set whose members already run (newer adopted builds) needs no restart.
        assertEquals(new BedrockState(SET_2, null, false), first.boot().committed(SET_2, false));
        // Survives the restart on disk.
        Path file = folder.resolve("state.json");
        new BedrockState(SET_1, SET_2, false).write(file);
        assertEquals(new BedrockState(SET_1, SET_2, false), BedrockState.read(file));
    }

    @Test
    void aSetIsClaimedAsRunningOnlyWhileAllItsMembersRun() {
        var set = BedrockSection.fromPlan(SET_1.toJson(), com.google.gson.JsonParser.parseString("""
            {"dependencies":[
              {"name":"Geyser-Spigot","key":"provider/geyser/g.jar"},
              {"name":"floodgate","key":"provider/floodgate/f.jar"},
              {"name":"ViaVersion","key":"provider/viaversion/v.jar"},
              {"name":"Citizens","key":"provider/citizens/c.jar"}
            ]}""").getAsJsonObject());
        assertEquals(List.of("Geyser-Spigot", "floodgate", "ViaVersion"), set.members());
        var geyser = Optional.of(new ProviderApis.GeyserObservation(25565, List.of("26.30"), "26.2"));

        var all = BedrockStatus.evaluate(new BedrockState(set, null, false), true, true, geyser, Map.of(),
            name -> true, List.of()).toJson();
        var viaMissing = BedrockStatus.evaluate(new BedrockState(set, null, false), true, true, geyser, Map.of(),
            name -> !name.equals("ViaVersion"), List.of()).toJson();

        assertEquals("active", all.get("state").getAsString());
        assertEquals("set-1", all.get("setId").getAsString());
        assertEquals("degraded", viaMissing.get("state").getAsString());
        assertFalse(viaMissing.has("setId"), "never a Set whose members are not present");
        assertTrue(viaMissing.get("reason").getAsString().contains("ViaVersion"));
    }

    @Test
    void aFailedSetDownloadDegradesAndOutranksARestartPrompt() {
        var json = BedrockStatus.evaluate(new BedrockState(SET_1, SET_2, false), true, true,
            Optional.of(new ProviderApis.GeyserObservation(25565, List.of("26.30"), "26.2")), Map.of(),
            name -> true, List.of("Geyser-Spigot download failed: Artifact Geyser-Spigot failed download")).toJson();

        assertEquals("degraded", json.get("state").getAsString());
        assertEquals("Geyser-Spigot download failed: Artifact Geyser-Spigot failed download",
            json.get("reason").getAsString());
    }

    @Test
    void aRollbackToAnOlderSetIsStagedAndThenRuns() {
        var onSet2 = new BedrockState(SET_2, null, false);

        var rolledBack = onSet2.committed(SET_1, true);

        assertEquals(new BedrockState(SET_2, SET_1, false), rolledBack);
        var status = BedrockStatus.evaluate(rolledBack, true, true,
            Optional.of(new ProviderApis.GeyserObservation(25565, SET_2.bedrockVersions(), "26.2")), Map.of()).toJson();
        assertEquals("restart-pending", status.get("state").getAsString());
        assertEquals("set-2", status.get("setId").getAsString());
        assertEquals(new BedrockState(SET_1, null, false), rolledBack.boot());
    }

    @Test
    void theRestartPromptIsFirmerWhenTheStagedSetAdmitsNewBedrockVersions() {
        var staged = new BedrockState.StagedSet(SET_2);
        assertEquals(List.of("26.51"), RestartPrompt.newVersions(SET_2, SET_1.bedrockVersions()));
        assertTrue(RestartPrompt.consoleLine(staged, SET_1.bedrockVersions()).contains("RESTART REQUIRED"));
        assertFalse(RestartPrompt.consoleLine(new BedrockState.StagedSet(SET_1), SET_2.bedrockVersions())
            .contains("RESTART REQUIRED"));
        assertEquals(3, RestartPrompt.messages(staged, SET_1.bedrockVersions()).size());
    }

    @Test
    void theRestartPromptListsEveryPendingEntryAndTheBootClearsThem() throws Exception {
        var running = new BedrockState(SET_1, null, false);
        var staged = running.committed(SET_2, true);
        var both = staged.itemsChanged();

        assertEquals(List.of(), running.pending());
        assertEquals(List.of(new BedrockState.StagedSet(SET_2), new BedrockState.NewItems()), both.pending());
        // Ops hear an entry once, as it appears; a plan that keeps the Set staged says nothing new.
        assertEquals(List.of(new BedrockState.NewItems()), RestartPrompt.appeared(staged, both));
        assertEquals(List.of(), RestartPrompt.appeared(both, both.committed(SET_2, true)));
        assertTrue(both.committed(SET_2, true).itemsWaiting(), "a plan commit keeps the Items waiting");
        assertTrue(RestartPrompt.consoleLine(new BedrockState.NewItems(), List.of()).contains("restart"));
        assertEquals(2, RestartPrompt.messages(new BedrockState.NewItems(), List.of()).size());
        // The restart applies both; waiting Items are never read back from disk.
        assertEquals(new BedrockState(SET_2, null, false), both.boot());
        assertEquals(List.of(), both.boot().pending());
        Path file = folder.resolve("state.json");
        both.write(file);
        assertEquals(new BedrockState(SET_1, SET_2, false), BedrockState.read(file));
    }

    @Test
    void customItemsAreReportedBesideTheStateAndNeverChangeIt() {
        var geyser = Optional.of(new ProviderApis.GeyserObservation(25565, List.of("26.30"), "26.2"));
        List<String> problems = new ArrayList<>();
        problems.add("Geyser gameplay.enable-custom-content is false: Bedrock players see Custom Items as their base item.");
        problems.add("Geyser gameplay.enable-custom-content is false: Bedrock players see Custom Items as their base item.");
        problems.add("x".repeat(400));
        for (int i = 0; i < 20; i++) problems.add("Geyser custom_mappings/operator-" + i + ".json also maps a look of ours.");

        var plain = BedrockStatus.evaluate(new BedrockState(SET_1, null, false), true, true, geyser, Map.of()).toJson();
        var json = BedrockStatus.evaluate(new BedrockState(SET_1, null, true), true, true, geyser, Map.of())
            .withCustomItems(new BedrockStatus.CustomItems(true, problems)).toJson();

        assertFalse(plain.has("customItems"), "absent while the server has no Bedrock Pack");
        assertEquals("active", json.get("state").getAsString(), "waiting Items never make the state restart-pending");
        var items = json.getAsJsonObject("customItems");
        assertEquals(Set.of("restartPending", "problems"), items.keySet());
        assertTrue(items.get("restartPending").getAsBoolean());
        var reported = items.getAsJsonArray("problems").asList().stream().map(element -> element.getAsString()).toList();
        assertEquals(16, reported.size());
        assertEquals(1, reported.stream().filter(problem -> problem.startsWith("Geyser gameplay")).count());
        assertTrue(reported.stream().allMatch(problem -> !problem.isEmpty() && problem.length() <= 300));
    }
}
