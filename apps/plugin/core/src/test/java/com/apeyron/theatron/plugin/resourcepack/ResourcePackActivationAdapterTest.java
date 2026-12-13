package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.plugin.runtime.PreparedRuntimeModule;
import com.apeyron.theatron.plugin.runtime.RuntimePresentation;
import com.apeyron.theatron.plugin.runtime.RuntimeSnapshot;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ResourcePackActivationAdapterTest {

    @Test
    void joinCannotObserveThePackHalfwayThroughThePublicationGate() throws Exception {
        ResourcePackDispatcher dispatcher = new ResourcePackDispatcher("paper-1.21.4");
        RuntimePresentation old = presentation("old");
        RuntimePresentation next = presentation("next");
        dispatcher.publish(Optional.of(old));
        ResourcePackActivationAdapter adapter = new ResourcePackActivationAdapter(dispatcher, List::of);
        PreparedRuntimeModule prepared = adapter.prepare(snapshot(next));
        CountDownLatch insideGate = new CountDownLatch(1);
        CountDownLatch finishPublication = new CountDownLatch(1);
        FakePlayer joining = new FakePlayer();

        try (var tasks = Executors.newVirtualThreadPerTaskExecutor()) {
            var publication = tasks.submit(() -> {
                RuntimePublicationGate.publish(() -> {
                    insideGate.countDown();
                    assertTrue(finishPublication.await(5, TimeUnit.SECONDS));
                    prepared.publish();
                });
                return null;
            });
            assertTrue(insideGate.await(5, TimeUnit.SECONDS));
            var join = tasks.submit(() -> dispatcher.dispatch(joining));
            assertThrows(java.util.concurrent.TimeoutException.class,
                () -> join.get(100, TimeUnit.MILLISECONDS),
                "join must wait for the complete publication");

            finishPublication.countDown();
            publication.get(5, TimeUnit.SECONDS);
            assertTrue(join.get(5, TimeUnit.SECONDS));
        }

        assertEquals(List.of(next.resourcePack().orElseThrow().uuid()), joining.requests);
    }

    @Test
    void compensationRestoresThePreviousCachedProjection() throws Exception {
        ResourcePackDispatcher dispatcher = new ResourcePackDispatcher("paper-1.21.4");
        RuntimePresentation old = presentation("old");
        RuntimePresentation next = presentation("next");
        FakePlayer online = new FakePlayer();
        dispatcher.publish(Optional.of(old));
        PreparedRuntimeModule prepared = new ResourcePackActivationAdapter(dispatcher, () -> List.of(online))
            .prepare(snapshot(next));

        RuntimePublicationGate.publish(prepared::publish);
        prepared.afterPublish();
        RuntimePublicationGate.publish(() -> prepared.compensate(null));
        prepared.afterPublish();

        assertEquals(Optional.of(old), dispatcher.activePresentation());
        assertEquals(List.of(old.resourcePack().orElseThrow().uuid(), next.resourcePack().orElseThrow().uuid()),
            online.removals);
        assertEquals(List.of(next.resourcePack().orElseThrow().uuid(), old.resourcePack().orElseThrow().uuid()),
            online.requests);
    }

    @Test
    void activationCatchesUpPlayersWhoJoinedBeforeThePackWasReady() throws Exception {
        ResourcePackDispatcher dispatcher = new ResourcePackDispatcher("paper-1.21.4");
        RuntimePresentation old = presentation("old");
        RuntimePresentation next = presentation("next");
        FakePlayer online = new FakePlayer();
        dispatcher.publish(Optional.of(old));
        PreparedRuntimeModule prepared = new ResourcePackActivationAdapter(
            dispatcher, () -> List.of(online)).prepare(snapshot(next));

        RuntimePublicationGate.publish(prepared::publish);
        prepared.afterPublish();

        assertEquals(List.of(old.resourcePack().orElseThrow().uuid()), online.removals);
        assertEquals(List.of(next.resourcePack().orElseThrow().uuid()), online.requests);
    }

    @Test
    void deactivationRemovesThePreviousPackFromOnlinePlayersAndTheJoinCache() throws Exception {
        ResourcePackDispatcher dispatcher = new ResourcePackDispatcher("paper-1.21.4");
        RuntimePresentation old = presentation("old");
        FakePlayer online = new FakePlayer();
        dispatcher.publish(Optional.of(old));
        RuntimeSnapshot empty = new RuntimeSnapshot(
            1, List.of(), List.of(), List.of(), "0".repeat(64));
        PreparedRuntimeModule prepared = new ResourcePackActivationAdapter(
            dispatcher, () -> List.of(online)).prepare(empty);

        RuntimePublicationGate.publish(prepared::publish);
        prepared.afterPublish();

        assertEquals(Optional.empty(), dispatcher.activePresentation());
        assertEquals(List.of(old.resourcePack().orElseThrow().uuid()), online.removals);
        assertEquals(List.of(), online.requests);
        assertTrue(!dispatcher.dispatch(new FakePlayer()));
    }

    private static RuntimeSnapshot snapshot(RuntimePresentation presentation) {
        RuntimeMaterializationContext context = RuntimeMaterializationContext.verified(
            presentation.acquiredDeploymentId(), presentation.runtimeSnapshotHash(), presentation.exactTarget(),
            presentation.presentationInputHash(), presentation.resourcePack().orElse(null));
        return new RuntimeSnapshot(1, List.of(), List.of(), List.of(), presentation.runtimeSnapshotHash(), context);
    }

    private static RuntimePresentation presentation(String id) {
        UUID packId = UUID.nameUUIDFromBytes(id.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        RuntimeResourcePackManifest pack = new RuntimeResourcePackManifest(
            packId, URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/" + id + ".zip"),
            "1".repeat(40), "2".repeat(64), 42, true, "Theatron", 46,
            new TreeSet<>(List.of("theatron:item/" + id)), Optional.empty());
        return new RuntimePresentation(
            "acquired-" + id, "a".repeat(64), "paper-1.21.4", "b".repeat(64), Optional.of(pack));
    }

    private static final class FakePlayer implements ResourcePackDispatcher.PlayerPort {
        private final java.util.ArrayList<UUID> requests = new java.util.ArrayList<>();
        private final java.util.ArrayList<UUID> removals = new java.util.ArrayList<>();
        @Override public boolean connected() { return true; }
        @Override public void request(RuntimeResourcePackManifest manifest) { requests.add(manifest.uuid()); }
        @Override public void remove(UUID packId) { removals.add(packId); }
    }
}
