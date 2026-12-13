package com.apeyron.theatron.plugin.provisioning;

import com.apeyron.theatron.api.provider.ManagedProviders;
import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.ServerCredential;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.plugin.java.JavaPlugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSession;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.Authenticator;
import java.net.CookieHandler;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executor;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

/**
 * The kernel's generic Bedrock Support hooks (ADR-0147 §2, §4, §7): upstream pins, provider
 * origins, adoption without downgrade, removal by origin and the first-install seed. The upstream
 * hosts are real names; only the HTTP client is fake, and it records every URL it was asked for.
 */
final class ProvisionerBedrockTest {
    private static final String VIA_URL =
        "https://hangarcdn.papermc.io/plugins/ViaVersion/ViaVersion/versions/5.12.0/PAPER/ViaVersion-5.12.0.jar";
    private static final String GEYSER_URL =
        "https://download.geysermc.org/v2/projects/geyser/versions/2.11.3/builds/1246/downloads/spigot";

    private ServerMock server;
    private JavaPlugin plugin;
    private Path dataDir;
    private Path pluginsDir;
    private Path updateDir;
    private Provisioner provisioner;
    private final FakeUpstream upstream = new FakeUpstream();
    private final List<Path> written = new ArrayList<>();

    @BeforeEach
    void mock() throws Exception {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBedrock");
        dataDir = plugin.getDataFolder().toPath();
        pluginsDir = dataDir.getParent();
        updateDir = server.getUpdateFolderFile().toPath();
        Files.createDirectories(pluginsDir);
        newProvisioner();
    }

    @AfterEach
    void unmock() throws Exception {
        provisioner.shutdown();
        MockBukkit.unmock();
        for (Path path : written) Files.deleteIfExists(path);
        for (Path directory : List.of(dataDir, updateDir)) {
            if (!Files.exists(directory)) continue;
            try (var paths = Files.walk(directory)) {
                for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
            }
        }
        System.clearProperty("geyserUdpPort");
    }

    @Test
    void anUpstreamPinIsFetchedFromItsAllowlistedHostAndRecordedAsInstalled() throws Exception {
        byte[] via = {5, 12, 0};
        upstream.serve(VIA_URL, via);

        assertTrue(provision(List.of(viaPin("5.12.0", via)), bedrockPlan()));

        assertEquals(List.of(VIA_URL), upstream.requested);
        assertArrayEquals(via, Files.readAllBytes(pluginsDir.resolve(Provisioner.managedFileName("ViaVersion"))));
        var entry = new ManagedProviderState(dataDir).entry("ViaVersion");
        assertEquals(ManagedProviderState.INSTALLED, entry.origin());
        assertEquals("provider/viaversion/ViaVersion-5.12.0.jar", entry.key());
        assertEquals(Optional.of(ManagedProviders.Origin.INSTALLED),
            provisioner.managedProvidersView().origin("ViaVersion"));
    }

    @Test
    void anUpstreamPinOnAnyOtherHostIsRefusedBeforeAConnection() throws Exception {
        var pin = new Frames.Dependency("ViaVersion", "5.12.0", "provider/viaversion/ViaVersion-5.12.0.jar",
            sha256(new byte[]{1}), true, List.of(), "https://example.com/ViaVersion.jar");

        assertFalse(provision(List.of(pin), bedrockPlan()));

        assertEquals(List.of(), upstream.requested);
        assertEquals("failed", provisioner.installationState());
        assertFalse(Files.exists(pluginsDir.resolve(Provisioner.managedFileName("ViaVersion"))));
        assertThrows(java.io.IOException.class, () -> Provisioner.upstreamUri("http://hangarcdn.papermc.io/x.jar"));
        assertThrows(java.io.IOException.class, () -> Provisioner.upstreamUri("https://hangarcdn.papermc.io:8443/x.jar"));
        assertThrows(java.io.IOException.class, () -> Provisioner.upstreamUri("https://user@hangarcdn.papermc.io/x.jar"));
        assertDoesNotThrow(() -> Provisioner.upstreamUri(GEYSER_URL));
    }

    @Test
    void upstreamBytesThatDoNotMatchThePinnedDigestNeverReachThePluginsFolder() throws Exception {
        upstream.serve(VIA_URL, new byte[]{6, 6, 6});

        assertFalse(provision(List.of(viaPin("5.12.0", new byte[]{5, 12, 0})), bedrockPlan()));

        assertEquals(List.of(VIA_URL), upstream.requested);
        assertFalse(Files.exists(pluginsDir.resolve(Provisioner.managedFileName("ViaVersion"))));
        assertFalse(new ManagedProviderState(dataDir).owns("ViaVersion"));
    }

    @Test
    void aLedgerWrittenBeforeOriginsReadsAsInstalled() throws Exception {
        Files.createDirectories(dataDir);
        Files.writeString(dataDir.resolve("managed-providers.json"),
            "{\"Citizens\":{\"name\":\"Citizens\",\"version\":\"2.0.37\",\"key\":\"provider/citizens.jar\",\"sha256\":\""
                + sha256(new byte[]{1}) + "\"}}");

        var entry = new ManagedProviderState(dataDir).entry("Citizens");

        assertEquals(ManagedProviderState.INSTALLED, entry.origin());
        assertFalse(entry.adopted());
        assertEquals(Provisioner.managedFileName("Citizens"), entry.fileName());
        assertTrue(entry.ownsConfiguration(), "every configuration an older kernel installed is Theatron's");
        assertEquals(Set.of("Citizens"), new ManagedProviderState(dataDir).installedNames());
    }

    @Test
    void anOlderOperatorBuildIsAdoptedAndReplacedThroughTheUpdateFolder() throws Exception {
        Path operatorJar = write(pluginsDir.resolve("ViaVersion-5.11.0.jar"), new byte[]{5, 11, 0});
        provisioner.runningPlugins = () -> List.of(running("ViaVersion", "5.11.0", operatorJar));
        byte[] via = {5, 12, 0};
        upstream.serve(VIA_URL, via);

        assertTrue(provision(List.of(viaPin("5.12.0", via)), bedrockPlan()));

        assertEquals("restart-required", provisioner.installationState());
        // The operator's own file is updated in place at the next restart; nothing is doubled.
        assertArrayEquals(new byte[]{5, 11, 0}, Files.readAllBytes(operatorJar));
        assertArrayEquals(via, Files.readAllBytes(updateDir.resolve("ViaVersion-5.11.0.jar")));
        assertFalse(Files.exists(pluginsDir.resolve(Provisioner.managedFileName("ViaVersion"))));
        var entry = new ManagedProviderState(dataDir).entry("ViaVersion");
        assertEquals(ManagedProviderState.ADOPTED, entry.origin());
        assertEquals("ViaVersion-5.11.0.jar", entry.file());
        assertEquals("5.12.0", entry.version());
        assertEquals(Optional.of(ManagedProviders.Origin.ADOPTED),
            provisioner.managedProvidersView().origin("ViaVersion"));
        assertFalse(provisioner.managedProvidersView().ownsConfiguration("ViaVersion"));
        // The operator's own build is kept before the restart replaces it.
        assertEquals(List.of(backup(new byte[]{5, 11, 0}, "ViaVersion-5.11.0.jar")), backups());
        assertArrayEquals(new byte[]{5, 11, 0}, Files.readAllBytes(backups().getFirst()));
    }

    @Test
    void anUpdateTheOperatorStagedIsNeverReplacedByANewerPin() throws Exception {
        Path operatorJar = write(pluginsDir.resolve("ViaVersion-5.11.0.jar"), new byte[]{5, 11, 0});
        Path operatorUpdate = write(updateDir.resolve("ViaVersion-5.11.0.jar"), new byte[]{5, 13, 0});
        provisioner.runningPlugins = () -> List.of(running("ViaVersion", "5.11.0", operatorJar));
        upstream.serve(VIA_URL, new byte[]{5, 12, 0});

        assertTrue(provision(List.of(viaPin("5.12.0", new byte[]{5, 12, 0})), bedrockPlan()));

        assertEquals(List.of(), upstream.requested);
        assertArrayEquals(new byte[]{5, 13, 0}, Files.readAllBytes(operatorUpdate), "the operator's update stays");
        assertEquals(List.of(), backups(), "nothing of Theatron's replaces it, so nothing is copied");
        assertArrayEquals(new byte[]{5, 11, 0}, Files.readAllBytes(operatorJar));
        var entry = new ManagedProviderState(dataDir).entry("ViaVersion");
        assertEquals(ManagedProviderState.ADOPTED, entry.origin());
        assertEquals("5.11.0", entry.version());
        assertNull(entry.sha256(), "the operator's own bytes are not Theatron's");
    }

    @Test
    void aNewerOperatorBuildIsAdoptedAndNeverDowngraded() throws Exception {
        Path operatorJar = write(pluginsDir.resolve("ViaVersion.jar"), new byte[]{5, 13, 0});
        provisioner.runningPlugins = () -> List.of(running("ViaVersion", "5.13.0", operatorJar));
        upstream.serve(VIA_URL, new byte[]{5, 12, 0});

        assertTrue(provision(List.of(viaPin("5.12.0", new byte[]{5, 12, 0})), bedrockPlan()));

        assertEquals(List.of(), upstream.requested);
        assertFalse(Files.exists(updateDir.resolve("ViaVersion.jar")));
        assertArrayEquals(new byte[]{5, 13, 0}, Files.readAllBytes(operatorJar));
        var entry = new ManagedProviderState(dataDir).entry("ViaVersion");
        assertEquals(ManagedProviderState.ADOPTED, entry.origin());
        assertEquals("5.13.0", entry.version());
        assertNull(entry.sha256(), "the operator's own bytes are not Theatron's");
    }

    @Test
    void withoutABedrockSectionAnOperatorPluginStaysTheOperatorsAsBefore() throws Exception {
        Path operatorJar = write(pluginsDir.resolve("ViaVersion-5.11.0.jar"), new byte[]{5, 11, 0});
        provisioner.runningPlugins = () -> List.of(running("ViaVersion", "5.11.0", operatorJar));
        upstream.serve(VIA_URL, new byte[]{5, 12, 0});

        assertTrue(provision(List.of(viaPin("5.12.0", new byte[]{5, 12, 0})), plan(null)));

        assertEquals(List.of(), upstream.requested);
        assertFalse(Files.exists(updateDir.resolve("ViaVersion-5.11.0.jar")));
        assertFalse(new ManagedProviderState(dataDir).owns("ViaVersion"));
    }

    @Test
    void aDroppedInstalledProviderIsRemovedAndADroppedAdoptedOneIsForgottenInPlace() throws Exception {
        Path geyser = write(pluginsDir.resolve(Provisioner.managedFileName("Geyser-Spigot")), new byte[]{1});
        Path operatorVia = write(pluginsDir.resolve("ViaVersion.jar"), new byte[]{2});
        Path stagedVia = write(updateDir.resolve("ViaVersion.jar"), new byte[]{3});
        var ledger = new ManagedProviderState(dataDir);
        Files.createDirectories(dataDir);
        ledger.writeReplacement(List.of(
            new ManagedProviderState.Entry("Geyser-Spigot", "2.11.3", "provider/geyser/g.jar", sha256(new byte[]{1})),
            new ManagedProviderState.Entry("ViaVersion", "5.12.0", "provider/viaversion/v.jar", sha256(new byte[]{3}),
                ManagedProviderState.ADOPTED, "ViaVersion.jar", null)), pluginsDir, ledger.file());
        newProvisioner();

        // Bedrock Support turned off: the plan no longer pins the Set.
        assertTrue(provision(List.of(), plan(null)));

        assertFalse(Files.exists(geyser));
        assertTrue(Files.exists(dataDir.resolve("provider-quarantine")
            .resolve("theatron-provider-geyser-spigot-installed.jar")));
        assertArrayEquals(new byte[]{2}, Files.readAllBytes(operatorVia), "the operator's jar stays");
        assertFalse(Files.exists(stagedVia), "an update Theatron staged over it is withdrawn");
        assertEquals(Set.of(), new ManagedProviderState(dataDir).names());
    }

    @Test
    void aFirstInstallSeedIsAttachedOnceAppliedUntilDoneAndNeverForAnAdoptedProvider() throws Exception {
        moduleJar("bedrock", """
            id: bedrock
            provider-seeds:
              - provider: Geyser-Spigot
                system-properties:
                  geyserUdpPort: server
            """);
        byte[] geyser = {2, 11, 3};
        upstream.serve(GEYSER_URL, geyser);

        assertTrue(provision(List.of(geyserPin(geyser)), bedrockPlan()));

        var view = provisioner.managedProvidersView();
        assertTrue(view.seedPending("Geyser-Spigot"));
        assertTrue(view.ownsConfiguration("Geyser-Spigot"));
        assertEquals(Map.of("geyserUdpPort", "server"),
            new ManagedProviderState(dataDir).entry("Geyser-Spigot").seed().systemProperties());

        // The next boot applies it before Geyser starts.
        newProvisioner();
        provisioner.applyProviderSeeds();
        assertEquals("server", System.getProperty("geyserUdpPort"));

        provisioner.managedProvidersView().completeSeed("Geyser-Spigot").get(5, TimeUnit.SECONDS);
        assertNull(System.getProperty("geyserUdpPort"));
        assertFalse(provisioner.managedProvidersView().seedPending("Geyser-Spigot"));
        newProvisioner();
        provisioner.applyProviderSeeds();
        assertNull(System.getProperty("geyserUdpPort"), "never again");

        // Re-provisioning the same provider keeps the completed seed; it is not attached again.
        assertTrue(provision(List.of(geyserPin(geyser)), bedrockPlan()));
        assertTrue(new ManagedProviderState(dataDir).entry("Geyser-Spigot").seed().done());
        assertFalse(provisioner.managedProvidersView().seedPending("Geyser-Spigot"));
    }

    @Test
    void anAdoptedProviderNeverReceivesTheSeed() throws Exception {
        moduleJar("bedrock", """
            id: bedrock
            provider-seeds:
              - provider: Geyser-Spigot
                system-properties:
                  geyserUdpPort: server
            """);
        Path operatorJar = write(pluginsDir.resolve("Geyser-Spigot.jar"), new byte[]{9});
        provisioner.runningPlugins = () -> List.of(running("Geyser-Spigot", "2.12.0", operatorJar));

        assertTrue(provision(List.of(geyserPin(new byte[]{2, 11, 3})), bedrockPlan()));

        var entry = new ManagedProviderState(dataDir).entry("Geyser-Spigot");
        assertEquals(ManagedProviderState.ADOPTED, entry.origin());
        assertNull(entry.seed());
        assertFalse(provisioner.managedProvidersView().seedPending("Geyser-Spigot"));
        provisioner.applyProviderSeeds();
        assertNull(System.getProperty("geyserUdpPort"));
    }

    @Test
    void aConfigurationTheOperatorsEarlierInstallLeftBehindStaysTheirsAndGetsNoSeed() throws Exception {
        moduleJar("bedrock", """
            id: bedrock
            provider-seeds:
              - provider: Geyser-Spigot
                system-properties:
                  geyserUdpPort: server
            """);
        byte[] config = "bedrock:\n  port: 19132\n".getBytes(StandardCharsets.UTF_8);
        Path operatorConfig = write(pluginsDir.resolve("Geyser-Spigot").resolve("config.yml"), config);
        byte[] geyser = {2, 11, 3};
        upstream.serve(GEYSER_URL, geyser);

        assertTrue(provision(List.of(geyserPin(geyser)), bedrockPlan()));

        var view = provisioner.managedProvidersView();
        assertEquals(Optional.of(ManagedProviders.Origin.INSTALLED), view.origin("Geyser-Spigot"));
        assertFalse(view.ownsConfiguration("Geyser-Spigot"));
        assertFalse(view.seedPending("Geyser-Spigot"), "no Java port for one boot, no clone-remote-port");
        assertNull(new ManagedProviderState(dataDir).entry("Geyser-Spigot").seed());
        newProvisioner();
        provisioner.applyProviderSeeds();
        assertNull(System.getProperty("geyserUdpPort"));
        assertArrayEquals(config, Files.readAllBytes(operatorConfig));

        // An update of the same installed provider keeps the configuration the operator's.
        byte[] next = {2, 11, 4};
        upstream.serve(GEYSER_URL, next);
        assertTrue(provision(List.of(geyserPin(next)), bedrockPlan()));
        assertFalse(provisioner.managedProvidersView().ownsConfiguration("Geyser-Spigot"));
    }

    @Test
    void aCommittedPlanReachesModulesWithItsRestartOutcome() throws Exception {
        byte[] via = {5, 12, 0};
        upstream.serve(VIA_URL, via);
        var commits = new CopyOnWriteArrayList<ManagedProviders.PlanCommit>();
        provisioner.managedProvidersView().onPlanCommitted(commits::add);

        assertTrue(provision(List.of(viaPin("5.12.0", via)), bedrockPlan()));

        assertEquals(1, commits.size());
        assertTrue(commits.getFirst().restartPending());
        assertEquals("set-7", commits.getFirst().section("bedrock").orElseThrow().get("setId").getAsString());
        // A late listener is replayed the latest commit.
        var late = new CopyOnWriteArrayList<ManagedProviders.PlanCommit>();
        provisioner.managedProvidersView().onPlanCommitted(late::add);
        assertEquals(1, late.size());
    }

    @Test
    void aLocalDevelopmentNoticeInstallsTheSetAndCommitsItsPlanToModules() throws Exception {
        // A local development notice owns providers but never modules: the checkout's own build.
        byte[] geyser = {2, 11, 3};
        upstream.serve(GEYSER_URL, geyser);
        var commits = new CopyOnWriteArrayList<ManagedProviders.PlanCommit>();
        provisioner.managedProvidersView().onPlanCommitted(commits::add);

        assertTrue(provision(List.of(geyserPin(geyser)), List.of(), bedrockPlan(), Provisioner.Scope.PROVIDERS));

        assertEquals(Set.of("Geyser-Spigot"), new ManagedProviderState(dataDir).installedNames());
        assertEquals(1, commits.size());
        assertEquals("set-7", commits.getFirst().section("bedrock").orElseThrow().get("setId").getAsString());
        assertTrue(commits.getFirst().restartPending());
    }

    @Test
    void anIncrementalNoticeNeverCommitsAPlan() throws Exception {
        byte[] geyser = {2, 11, 3};
        upstream.serve(GEYSER_URL, geyser);
        var commits = new CopyOnWriteArrayList<ManagedProviders.PlanCommit>();
        provisioner.managedProvidersView().onPlanCommitted(commits::add);

        assertTrue(provision(List.of(geyserPin(geyser)), List.of(), bedrockPlan(), Provisioner.Scope.INCREMENTAL));

        assertEquals(List.of(), commits);
    }

    @Test
    void onlyTheAllowlistedSeedIsAcceptedAndAnythingElseIsRefusedWhole() throws Exception {
        moduleJar("a", seedDescriptor("Geyser-Spigot", "geyserUdpPort: server\n      java.home: /tmp"));
        moduleJar("b", seedDescriptor("Geyser-Spigot", "geyserUdpPort: 19133"));
        moduleJar("c", seedDescriptor("floodgate", "floodgateKey: x"));
        moduleJar("d", seedDescriptor("Geyser-Spigot", "geyserUdpPort: server"));

        assertEquals(Map.of(), ProviderSeedDeclarations.readOne(Provisioner.modulePath(dataDir, "a")));
        assertEquals(Map.of(), ProviderSeedDeclarations.readOne(Provisioner.modulePath(dataDir, "b")));
        assertEquals(Map.of(), ProviderSeedDeclarations.readOne(Provisioner.modulePath(dataDir, "c")));
        assertEquals(Map.of("Geyser-Spigot", Map.of("geyserUdpPort", "server")),
            ProviderSeedDeclarations.readOne(Provisioner.modulePath(dataDir, "d")));
    }

    @Test
    void aFailedOptionalSetPinDoesNotRollBackTheModuleInstalledBesideIt() throws Exception {
        byte[] module = {7, 7, 7};
        upstream.serve("https://mirror.invalid/plugin-module/theatron/bedrock.jar", module);
        var release = new Frames.ModuleRelease("bedrock", "0.3.8", 1, "plugin-module/theatron/bedrock.jar",
            sha256(module), module.length, true);
        var optionalGeyser = new Frames.Dependency("Geyser-Spigot", "2.11.3-b1246",
            "provider/geyser/geyser-2.11.3-1246.jar", sha256(new byte[]{1}), false, List.of(), GEYSER_URL);
        var commits = new CopyOnWriteArrayList<ManagedProviders.PlanCommit>();
        provisioner.managedProvidersView().onPlanCommitted(commits::add);

        assertTrue(provision(List.of(optionalGeyser), List.of(release), bedrockPlan()));

        assertArrayEquals(module, Files.readAllBytes(Provisioner.modulePath(dataDir, "bedrock")));
        assertTrue(new ManagedModuleState(dataDir).owns("bedrock"));
        assertFalse(new ManagedProviderState(dataDir).owns("Geyser-Spigot"));
        assertEquals(Set.of("Geyser-Spigot"), commits.getLast().providerFailures().keySet());
    }

    @Test
    void aRollbackReplacesBytesTheatronStagedButNeverTheOperatorsOwn() throws Exception {
        byte[] v1 = {1, 0}, v2 = {2, 0};
        String v1Url = VIA_URL.replace("5.12.0", "1.0"), v2Url = VIA_URL.replace("5.12.0", "2.0");
        upstream.serve(v1Url, v1);
        upstream.serve(v2Url, v2);
        Path operatorJar = write(pluginsDir.resolve("ViaVersion.jar"), v1);
        provisioner.runningPlugins = () -> List.of(running("ViaVersion", "1.0", operatorJar));

        // Set 2 upgrades the operator's 1.0, then the server restarts onto it.
        assertTrue(provision(List.of(via("2.0", v2, v2Url)), bedrockPlan()));
        Files.move(updateDir.resolve("ViaVersion.jar"), operatorJar, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        newProvisioner();
        provisioner.runningPlugins = () -> List.of(running("ViaVersion", "2.0", operatorJar));

        // Set 2 is rolled back to Set 1: Theatron's own 2.0 bytes go back to 1.0 at the next restart.
        assertTrue(provision(List.of(via("1.0", v1, v1Url)), bedrockPlan()));

        assertEquals("restart-required", provisioner.installationState());
        assertArrayEquals(v1, Files.readAllBytes(updateDir.resolve("ViaVersion.jar")));
        assertEquals("1.0", new ManagedProviderState(dataDir).entry("ViaVersion").version());
        // Only the operator's own 1.0 was kept, once: Theatron's 2.0 bytes are not theirs.
        assertEquals(List.of(backup(v1, "ViaVersion.jar")), backups());
    }

    @Test
    void theKernelsHttpClientNeverFollowsARedirect() {
        var client = com.apeyron.theatron.plugin.link.TheatronHttp.newClient(Runnable::run);
        assertEquals(HttpClient.Redirect.NEVER, client.followRedirects());
    }

    @Test
    void versionsOrderByNumbersThenBuildAndOtherwiseByStagingOrder() {
        assertEquals(Optional.of(1), ProviderVersions.compare("5.12.0", "5.11.9"));
        assertEquals(Optional.of(-1), ProviderVersions.compare("2.11.3-b1200", "2.11.3-b1246"));
        assertEquals(Optional.of(0), ProviderVersions.compare("v5.12", "5.12.0"));
        assertEquals(Optional.empty(), ProviderVersions.compare("2.11.3-b1246", "2.11.3-SNAPSHOT"));
        assertEquals(Optional.empty(), ProviderVersions.compare("git-abc", "5.12.0"));
        assertTrue(ProviderVersions.pinReplaces("5.12.0", "5.11.0", false));
        assertFalse(ProviderVersions.pinReplaces("5.12.0", "5.12.0", false));
        assertTrue(ProviderVersions.pinReplaces("5.12.0", "5.12.0", true), "different bytes Theatron staged");
        assertFalse(ProviderVersions.pinReplaces("2.11.3-b1246", "2.11.3-SNAPSHOT", false));
        assertTrue(ProviderVersions.pinReplaces("2.11.3-b1246", "2.11.3-SNAPSHOT", true));
        // Only the operator's bytes are protected from an older pin.
        assertFalse(ProviderVersions.pinReplaces("1.0", "2.0", false));
        assertTrue(ProviderVersions.pinReplaces("1.0", "2.0", true));
        // Numbers of any size never throw.
        String huge = "1".repeat(30);
        assertEquals(Optional.of(1), ProviderVersions.compare(huge + ".0", "5.12"));
        assertEquals(Optional.of(1), ProviderVersions.compare("2.11.3-b99999999999", "2.11.3-b1246"));
        assertFalse(ProviderVersions.pinReplaces("2.11.3-b1", "2.11.3-b99999999999999999999", false));
    }

    private boolean provision(List<Frames.Dependency> dependencies, JsonObject plan) throws Exception {
        return provision(dependencies, List.of(), plan);
    }

    private boolean provision(
        List<Frames.Dependency> dependencies, List<Frames.ModuleRelease> modules, JsonObject plan
    ) throws Exception {
        return provision(dependencies, modules, plan, Provisioner.Scope.COMPLETE);
    }

    private boolean provision(
        List<Frames.Dependency> dependencies, List<Frames.ModuleRelease> modules, JsonObject plan,
        Provisioner.Scope scope
    ) throws Exception {
        long generation = provisioner.beginConnection();
        var payload = new JsonObject();
        payload.add("modulePlan", plan);
        provisioner.observePlan(generation, Frames.modulePlan(payload));
        var completion = new CompletableFuture<Boolean>();
        provisioner.provisionFromLink(generation, dependencies, modules, scope,
            Set::of, Set::of, List::of, after -> after.run(), () -> 0, Map::of, Set::of, completion::complete);
        for (int i = 0; i < 20 && !completion.isDone(); i++) {
            server.getScheduler().performTicks(1);
            Thread.sleep(25);
        }
        return completion.get(5, TimeUnit.SECONDS);
    }

    private void newProvisioner() {
        if (provisioner != null) provisioner.shutdown();
        var credential = new ServerCredential();
        credential.set("test-token");
        provisioner = new Provisioner(plugin, plugin.getComponentLogger(), () -> "https://example.invalid",
            credential, () -> Optional.of((method, path, body) -> Map.of()), ignored -> upstream);
    }

    private static JsonObject bedrockPlan() {
        var bedrock = new JsonObject();
        bedrock.addProperty("setId", "set-7");
        bedrock.addProperty("seq", 7);
        bedrock.addProperty("geyserJavaVersion", "26.2");
        var versions = new JsonArray();
        versions.add("26.30");
        bedrock.add("bedrockVersions", versions);
        return plan(bedrock);
    }

    private static JsonObject plan(JsonObject bedrock) {
        var plan = new JsonObject();
        plan.addProperty("state", "ready");
        plan.addProperty("hash", "a".repeat(64));
        plan.add("modules", new JsonArray());
        plan.add("dependencies", new JsonArray());
        if (bedrock != null) plan.add("bedrock", bedrock);
        return plan;
    }

    private static Frames.Dependency viaPin(String version, byte[] bytes) throws Exception {
        return new Frames.Dependency("ViaVersion", version, "provider/viaversion/ViaVersion-" + version + ".jar",
            sha256(bytes), true, List.of(), VIA_URL);
    }

    private static Frames.Dependency via(String version, byte[] bytes, String url) throws Exception {
        return new Frames.Dependency("ViaVersion", version, "provider/viaversion/ViaVersion-" + version + ".jar",
            sha256(bytes), true, List.of(), url);
    }

    private static String seedDescriptor(String provider, String properties) {
        return "id: x\nprovider-seeds:\n  - provider: " + provider + "\n    system-properties:\n      "
            + properties + "\n";
    }

    private static Frames.Dependency geyserPin(byte[] bytes) throws Exception {
        return new Frames.Dependency("Geyser-Spigot", "2.11.3-b1246", "provider/geyser/geyser-2.11.3-1246.jar",
            sha256(bytes), true, List.of(), GEYSER_URL);
    }

    private static Provisioner.RunningPlugin running(String name, String version, Path jar) {
        return new Provisioner.RunningPlugin(name, version, true, jar);
    }

    private void moduleJar(String id, String descriptor) throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry("theatron-module.yml"));
            zip.write(descriptor.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        write(Provisioner.modulePath(dataDir, id), bytes.toByteArray());
    }

    /** Where the kernel keeps the operator's own build before replacing it. */
    private Path backup(byte[] bytes, String file) throws Exception {
        return dataDir.resolve("provider-backup").resolve(sha256(bytes).substring(0, 12)).resolve(file);
    }

    private List<Path> backups() throws Exception {
        Path folder = dataDir.resolve("provider-backup");
        if (!Files.isDirectory(folder)) return List.of();
        try (var paths = Files.walk(folder)) {
            return paths.filter(Files::isRegularFile).sorted().toList();
        }
    }

    private Path write(Path path, byte[] bytes) throws Exception {
        Files.createDirectories(path.getParent());
        written.add(path);
        return Files.write(path, bytes);
    }

    private static String sha256(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    /** The internet, as far as these tests go: fixed bodies by URL, and a log of what was asked. */
    private static final class FakeUpstream extends HttpClient {
        private final Map<String, byte[]> bodies = new ConcurrentHashMap<>();
        final List<String> requested = new CopyOnWriteArrayList<>();

        void serve(String url, byte[] body) {
            bodies.put(url, body);
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> CompletableFuture<HttpResponse<T>> sendAsync(
            HttpRequest request, HttpResponse.BodyHandler<T> handler
        ) {
            requested.add(request.uri().toString());
            byte[] body = bodies.get(request.uri().toString());
            int status = body == null ? 404 : 200;
            byte[] bytes = body == null ? new byte[0] : body;
            HttpResponse<InputStream> response = new HttpResponse<>() {
                @Override public int statusCode() { return status; }
                @Override public HttpRequest request() { return request; }
                @Override public Optional<HttpResponse<InputStream>> previousResponse() { return Optional.empty(); }
                @Override public HttpHeaders headers() {
                    return HttpHeaders.of(Map.of("content-length", List.of(String.valueOf(bytes.length))), (a, b) -> true);
                }
                @Override public InputStream body() { return new ByteArrayInputStream(bytes); }
                @Override public Optional<SSLSession> sslSession() { return Optional.empty(); }
                @Override public URI uri() { return request.uri(); }
                @Override public Version version() { return Version.HTTP_1_1; }
            };
            return CompletableFuture.completedFuture((HttpResponse<T>) response);
        }

        @Override
        public <T> CompletableFuture<HttpResponse<T>> sendAsync(
            HttpRequest request, HttpResponse.BodyHandler<T> handler, HttpResponse.PushPromiseHandler<T> push
        ) {
            return sendAsync(request, handler);
        }

        /** The engine's presign endpoint: a mirror URL for the requested key. */
        @Override
        @SuppressWarnings("unchecked")
        public <T> HttpResponse<T> send(HttpRequest request, HttpResponse.BodyHandler<T> handler) {
            String query = request.uri().getRawQuery();
            String key = java.net.URLDecoder.decode(query.substring("key=".length()), StandardCharsets.UTF_8);
            String body = "{\"url\":\"https://mirror.invalid/" + key + "\"}";
            HttpResponse<String> response = new HttpResponse<>() {
                @Override public int statusCode() { return 200; }
                @Override public HttpRequest request() { return request; }
                @Override public Optional<HttpResponse<String>> previousResponse() { return Optional.empty(); }
                @Override public HttpHeaders headers() { return HttpHeaders.of(Map.of(), (a, b) -> true); }
                @Override public String body() { return body; }
                @Override public Optional<SSLSession> sslSession() { return Optional.empty(); }
                @Override public URI uri() { return request.uri(); }
                @Override public Version version() { return Version.HTTP_1_1; }
            };
            return (HttpResponse<T>) response;
        }

        @Override public Optional<CookieHandler> cookieHandler() { return Optional.empty(); }
        @Override public Optional<Duration> connectTimeout() { return Optional.empty(); }
        @Override public Redirect followRedirects() { return Redirect.NEVER; }
        @Override public Optional<ProxySelector> proxy() { return Optional.empty(); }
        @Override public SSLContext sslContext() { return null; }
        @Override public SSLParameters sslParameters() { return null; }
        @Override public Optional<Authenticator> authenticator() { return Optional.empty(); }
        @Override public Version version() { return Version.HTTP_1_1; }
        @Override public Optional<Executor> executor() { return Optional.empty(); }
    }
}
