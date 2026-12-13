package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.RuntimeBedrockPackManifest;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import net.kyori.adventure.audience.Audience;
import net.kyori.adventure.text.Component;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.logging.Logger;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;

/** The Bedrock Pack installed against a temporary Geyser folder, and offered to fake sessions (ADR-0152). */
final class BedrockPackTest {
    private static final String HOST = "https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/v1/paper-26.2/bedrock/";
    private static final String OURS = """
        {"format_version":2,"items":{"minecraft:paper":[
          {"type":"definition","model":"theatron:item/karambit","bedrock_identifier":"theatron:karambit"},
          {"type":"definition","model":"theatron:item/energy","bedrock_identifier":"theatron:energy"}]}}""";
    private static final String OPERATOR = """
        {"format_version":2,"items":{"paper":[
          {"type":"legacy","custom_model_data":42,"bedrock_identifier":"shop:coin"},
          {"type":"group","model":"theatron:item/karambit","definitions":[{"bedrock_identifier":"shop:blade"}]}],
          "minecraft:flint":[{"type":"definition","model":"theatron:item/energy","bedrock_identifier":"shop:flint"}]}}""";

    @TempDir Path folder;
    private Path packs;
    private Path geyser;
    private Path customMappings;
    private final Map<URI, byte[]> served = new HashMap<>();
    private final List<URI> fetched = new ArrayList<>();
    private BedrockPackInstaller installer;

    @BeforeEach
    void setUp() throws IOException {
        packs = folder.resolve("module-data/bedrock/packs");
        geyser = folder.resolve("plugins/Geyser-Spigot");
        customMappings = Files.createDirectories(geyser.resolve("custom_mappings"));
        installer = new BedrockPackInstaller(packs, (source, maxBytes, target) -> {
            fetched.add(source);
            byte[] bytes = served.get(source);
            if (bytes == null) throw new IOException("HTTP 404");
            Files.write(target, bytes);
        });
    }

    @Test
    void installsThePackAndWritesOnlyTheatronJsonAtomicallyWhenItChanges() throws Exception {
        Files.writeString(customMappings.resolve("theatron.json"), "{}");
        Object staleFile = fileKey(customMappings.resolve("theatron.json"));
        var manifest = publish("pack-a", OURS);

        var outcome = installer.install(manifest, geyser, Set.of());

        assertEquals(List.of(), outcome.problems());
        assertTrue(outcome.mappingsChanged());
        assertEquals("pack-a", Files.readString(outcome.pack().file()));
        assertEquals(packs.resolve(manifest.sha256() + ".mcpack"), outcome.pack().file());
        assertEquals(OURS, Files.readString(customMappings.resolve("theatron.json")));
        assertEquals(Set.of("theatron.json"), names(customMappings), "no temporary file is left for Geyser to read");
        if (staleFile != null) {
            assertNotEquals(staleFile, fileKey(customMappings.resolve("theatron.json")), "replaced by a move, not rewritten in place");
        }

        fetched.clear();
        var modified = Files.getLastModifiedTime(customMappings.resolve("theatron.json"));
        var again = installer.install(manifest, geyser, Set.of(manifest.sha256()));

        assertEquals(List.of(), fetched, "a verified pack and current mappings are not downloaded again");
        assertFalse(again.mappingsChanged());
        assertEquals(outcome.pack(), again.pack());
        assertEquals(modified, Files.getLastModifiedTime(customMappings.resolve("theatron.json")));
    }

    @Test
    void reportsAnOperatorClaimOnOneOfOurLooksAndCustomContentOffWithoutTouchingEither() throws Exception {
        Files.writeString(customMappings.resolve("shop.json"), OPERATOR);
        Files.writeString(customMappings.resolve("unrelated.json"), """
            {"format_version":2,"items":{"minecraft:stick":[{"model":"shop:wand","bedrock_identifier":"shop:wand"}]}}""");
        String config = "bedrock:\n  port: 19132\ngameplay:\n  # Custom items\n  enable-custom-content: false\nconfig-version: 8\n";
        Files.writeString(geyser.resolve("config.yml"), config);

        var outcome = installer.install(publish("pack-a", OURS), geyser, Set.of());

        assertEquals(List.of(
            "Geyser gameplay.enable-custom-content is false: Bedrock players see Custom Items as their base item.",
            "Geyser custom_mappings/shop.json also maps theatron:item/karambit on minecraft:paper; "
                + "Theatron's mapping is left as it is."), outcome.problems());
        assertNotNull(outcome.pack(), "reported, never a reason to hold the pack back");
        assertEquals(OPERATOR, Files.readString(customMappings.resolve("shop.json")));
        assertEquals(config, Files.readString(geyser.resolve("config.yml")));
        assertEquals(Set.of("shop.json", "unrelated.json", "theatron.json"), names(customMappings));
    }

    @Test
    void keepsTheVerifiedPackInServiceWhenTheNextOneFailsToVerifyOrDownload() throws Exception {
        var first = installer.install(publish("pack-a", OURS), geyser, Set.of());
        var tampered = publish("pack-b", OURS.replace("energy", "potion"));
        served.put(tampered.uri(), "pack-b, altered in transit".getBytes(StandardCharsets.UTF_8));

        var refused = installer.install(tampered, geyser, Set.of(first.pack().sha256()));

        assertNull(refused.pack());
        assertFalse(refused.mappingsChanged());
        assertEquals(List.of("The Bedrock Pack does not match its signed SHA-256; the previous pack stays in service."),
            refused.problems());
        assertEquals("pack-a", Files.readString(first.pack().file()));
        assertEquals(OURS, Files.readString(customMappings.resolve("theatron.json")), "the pair changes together or not at all");
        assertEquals(Set.of(first.pack().file().getFileName().toString()), names(packs));

        var missing = publish("pack-c", OURS.replace("energy", "tonic"));
        served.remove(missing.mappingsUri());
        var unreachable = installer.install(missing, geyser, Set.of(first.pack().sha256()));

        assertNull(unreachable.pack());
        assertEquals(List.of("The Bedrock item mappings could not be downloaded (HTTP 404); the previous pack stays in service."),
            unreachable.problems());
        assertEquals(Set.of(first.pack().file().getFileName().toString()), names(packs));
    }

    @Test
    void keepsOnlyThePacksABedrockPlayerMayStillBeSent() throws Exception {
        var a = installer.install(publish("pack-a", OURS), geyser, Set.of()).pack();
        var b = installer.install(publish("pack-b", OURS), geyser, Set.of(a.sha256())).pack();
        var c = installer.install(publish("pack-c", OURS), geyser, Set.of(a.sha256(), b.sha256())).pack();
        assertEquals(3, names(packs).size());

        var d = installer.install(publish("pack-d", OURS), geyser, Set.of(a.sha256(), c.sha256())).pack();

        assertEquals(Set.of(a, c, d).stream().map(pack -> pack.file().getFileName().toString())
            .collect(Collectors.toSet()), names(packs));
    }

    @Test
    void aCommittedPlanWithoutBedrockSupportRemovesOnlyTheatronJson() throws Exception {
        Files.writeString(customMappings.resolve("shop.json"), OPERATOR);
        Files.writeString(geyser.resolve("config.yml"), "config-version: 8\n");
        var packs = packs(new FakeServer());
        packs.start();
        packs.published(Optional.of(publish("pack-a", OURS)));
        assertEquals(OURS, Files.readString(customMappings.resolve("theatron.json")));

        packs.planCommitted(false);

        assertEquals(Set.of("shop.json"), names(customMappings));
        assertEquals(Set.of("config.yml", "custom_mappings"), names(geyser));
        String next = OURS.replace("energy", "potion");
        packs.published(Optional.of(publish("pack-b", next)));
        assertEquals(Set.of("shop.json"), names(customMappings), "nothing is installed while Bedrock Support is off");

        packs.planCommitted(true);

        assertEquals(next, Files.readString(customMappings.resolve("theatron.json")));
    }

    @Test
    void aSessionGetsTheNewPackAboveTheStartPackAndEachPlayerOneRejoinNoticePerPack() {
        var sessions = new BedrockPackSessions();
        var a = new BedrockPackInstaller.Pack(folder.resolve("a.mcpack"), "a".repeat(64));
        var b = new BedrockPackInstaller.Pack(folder.resolve("b.mcpack"), "b".repeat(64));
        var c = new BedrockPackInstaller.Pack(folder.resolve("c.mcpack"), "c".repeat(64));

        var early = new FakeSession("early");
        sessions.offerTo(early);
        assertEquals(List.of(), early.offers, "nothing verified yet, nothing offered");
        assertEquals(List.of("early"), sessions.install(a, List.of("early")));
        var onA = new FakeSession("on-a");
        sessions.offerTo(onA);
        assertEquals(List.of(Map.entry(a.file(), BedrockPackSessions.CURRENT_PRIORITY)), onA.offers);

        assertEquals(List.of("early", "on-a"), sessions.install(b, List.of("early", "on-a")));
        assertEquals(List.of(), sessions.install(b, List.of("early", "on-a")), "once per player per pack");
        var onB = new FakeSession("on-b");
        sessions.offerTo(onB);
        assertEquals(List.of(Map.entry(b.file(), BedrockPackSessions.CURRENT_PRIORITY),
            Map.entry(a.file(), BedrockPackSessions.START_PRIORITY)), onB.offers,
            "the pack current at server start stays under the new one until the restart");
        assertTrue(BedrockPackSessions.START_PRIORITY > -50, "both above Geyser's integrated pack");

        assertEquals(List.of("on-a", "on-b"), sessions.install(c, List.of("on-a", "on-b")));
        assertEquals(Set.of(a.sha256(), c.sha256()), sessions.kept());
    }

    @Test
    void aBedrockLoginBeforeThePackIsReadyNeverKeepsTheLaterOnesFromIt() throws Exception {
        var server = new FakeServer(true);
        var packs = packs(server);
        packs.listen();
        var early = new FakeSession("early");
        server.login(early);
        assertEquals(List.of(), early.offers, "nothing verified yet, nothing offered");

        packs.start();
        packs.published(Optional.of(publish("pack-a", OURS)));
        var later = new FakeSession("later");
        server.login(later);

        assertEquals(1, later.offers.size(), "Geyser fixed its listeners at the first login: ours was among them");
        assertEquals(BedrockPackSessions.CURRENT_PRIORITY, later.offers.getFirst().getValue());
    }

    @Test
    void aBedrockPlayerWhoseSessionMissedThePackIsToldToRejoinAsTheyArrive() throws Exception {
        var server = new FakeServer(true);
        var packs = packs(server);
        packs.listen();
        // Still logging in, so not online, when the pack goes into service.
        server.login(new FakeSession("early"));
        packs.start();
        packs.published(Optional.of(publish("pack-a", OURS)));
        server.login(new FakeSession("later"));
        List<Component> early = new ArrayList<>();
        List<Component> later = new ArrayList<>();
        List<Component> unseen = new ArrayList<>();

        packs.joined("early", "Early", heard(early));
        packs.joined("later", "Later", heard(later));
        packs.joined("stranger", "Stranger", heard(unseen));

        assertEquals(1, early.size(), "a rejoin gets the pack");
        assertEquals(List.of(), later);
        assertEquals(List.of(), unseen, "a rejoin would not help one Geyser never asked about");
    }

    @Test
    void theMaterializerHandsOverTheManifestOnlyAfterPublication() throws Exception {
        var bedrock = publish("pack-a", OURS);
        var java = new RuntimeResourcePackManifest(UUID.fromString("123e4567-e89b-12d3-a456-426614174001"),
            URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/fixture.zip"), "e".repeat(40),
            "d".repeat(64), 4096, true, "Theatron story assets", 46, new TreeSet<>(), Optional.of(bedrock));
        AtomicReference<Optional<RuntimeBedrockPackManifest>> handed = new AtomicReference<>();
        var materializer = new BedrockPackMaterializer(handed::set);

        var prepared = materializer.prepare(RuntimeMaterializationContext.verified(
            "acq-1", "f".repeat(64), "paper-26.2", "a".repeat(64), java), List.of());
        prepared.apply();
        prepared.publish();
        assertNull(handed.get());
        prepared.afterPublish();
        assertEquals(Optional.of(bedrock), handed.get());

        materializer.prepare(RuntimeMaterializationContext.local(), List.of()).afterPublish();
        assertEquals(Optional.empty(), handed.get());
    }

    private BedrockPacks packs(FakeServer server) {
        return new BedrockPacks(installer, server, new DirectMainThread(), Runnable::run,
            Logger.getLogger(BedrockPackTest.class.getName()), () -> { }, () -> { });
    }

    private static Audience heard(List<Component> messages) {
        return new Audience() {
            @Override public void sendMessage(Component message) {
                messages.add(message);
            }
        };
    }

    private RuntimeBedrockPackManifest publish(String pack, String mappings) throws Exception {
        byte[] packBytes = pack.getBytes(StandardCharsets.UTF_8);
        byte[] mappingBytes = mappings.getBytes(StandardCharsets.UTF_8);
        URI packUri = URI.create(HOST + sha256(packBytes) + ".mcpack");
        URI mappingsUri = URI.create(HOST + sha256(mappingBytes) + ".json");
        served.put(packUri, packBytes);
        served.put(mappingsUri, mappingBytes);
        return new RuntimeBedrockPackManifest(packUri, sha256(packBytes), packBytes.length,
            UUID.nameUUIDFromBytes(packBytes), List.of(1, 0, 0), mappingsUri, sha256(mappingBytes), mappingBytes.length);
    }

    private static String sha256(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static Set<String> names(Path directory) throws IOException {
        try (var files = Files.list(directory)) {
            return files.map(file -> file.getFileName().toString()).collect(Collectors.toSet());
        }
    }

    private static Object fileKey(Path file) throws IOException {
        return Files.readAttributes(file, BasicFileAttributes.class).fileKey();
    }

    /** Geyser as it behaves: the pack event's listeners are fixed at the first Bedrock login. */
    private final class FakeServer implements BedrockPacks.Server {
        private final boolean geyserEnabled;
        private final List<Consumer<ProviderApis.PackSession>> listeners = new ArrayList<>();
        private List<Consumer<ProviderApis.PackSession>> fixed;

        FakeServer() {
            this(false);
        }

        FakeServer(boolean geyserEnabled) {
            this.geyserEnabled = geyserEnabled;
        }

        void login(FakeSession session) {
            if (fixed == null) fixed = List.copyOf(listeners);
            fixed.forEach(listener -> listener.accept(session));
        }

        @Override public Path geyserFolder() {
            return geyser;
        }

        @Override public boolean geyserEnabled() {
            return geyserEnabled;
        }

        @Override public Map<String, Audience> bedrockPlayers() {
            return Map.of();
        }

        @Override public Optional<Runnable> onSessionPacks(Consumer<ProviderApis.PackSession> listener) {
            listeners.add(listener);
            return Optional.of(() -> listeners.remove(listener));
        }

        @Override public Optional<String> xuid(UUID player) {
            return Optional.empty();
        }
    }

    private static final class DirectMainThread implements MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { task.run(); return () -> { }; }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> { }; }
    }

    private static final class FakeSession implements ProviderApis.PackSession {
        private final String xuid;
        private final List<Map.Entry<Path, Integer>> offers = new ArrayList<>();

        FakeSession(String xuid) {
            this.xuid = xuid;
        }

        @Override public String xuid() {
            return xuid;
        }

        @Override public void offer(Path pack, int priority) {
            offers.add(Map.entry(pack, priority));
        }
    }
}
