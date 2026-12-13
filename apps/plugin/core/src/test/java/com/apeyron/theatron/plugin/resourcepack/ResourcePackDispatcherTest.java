package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.plugin.runtime.RuntimePresentation;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ResourcePackDispatcherTest {

    @Test
    void dispatchesTheActiveVerifiedPackFromMemoryOnJoin() {
        ResourcePackDispatcher dispatcher = new ResourcePackDispatcher("paper-1.21.4");
        FakePlayer player = new FakePlayer();
        RuntimePresentation active = presentation("one", "paper-1.21.4");

        assertFalse(dispatcher.dispatch(player));
        dispatcher.publish(Optional.of(active));
        assertTrue(dispatcher.dispatch(player));
        assertEquals(List.of(active.resourcePack().orElseThrow().uuid()), player.requests);

        player.connected = false;
        assertFalse(dispatcher.dispatch(player));
        assertEquals(1, player.requests.size());
    }

    @Test
    void classifiesOnlyTerminalResultsForTheActivePack() {
        ResourcePackDispatcher dispatcher = new ResourcePackDispatcher("paper-1.21.4");
        RuntimePresentation active = presentation("one", "paper-1.21.4");
        UUID packId = active.resourcePack().orElseThrow().uuid();
        dispatcher.publish(Optional.of(active));

        assertEquals(Optional.empty(), dispatcher.clientResult(packId,
            ResourcePackDispatcher.ClientStatus.ACCEPTED));
        assertEquals(Optional.empty(), dispatcher.clientResult(UUID.randomUUID(),
            ResourcePackDispatcher.ClientStatus.DECLINED));
        assertEquals(Optional.of(ResourcePackDispatcher.ClientResult.LOADED),
            dispatcher.clientResult(packId, ResourcePackDispatcher.ClientStatus.SUCCESSFULLY_LOADED));
        assertEquals(Optional.of(ResourcePackDispatcher.ClientResult.DECLINED),
            dispatcher.clientResult(packId, ResourcePackDispatcher.ClientStatus.DECLINED));
        assertEquals(Optional.of(ResourcePackDispatcher.ClientResult.FAILED),
            dispatcher.clientResult(packId, ResourcePackDispatcher.ClientStatus.FAILED_DOWNLOAD));
    }

    @Test
    void refusesAProjectionForAnotherExactBuild() {
        ResourcePackDispatcher dispatcher = new ResourcePackDispatcher("paper-1.21.4");
        assertThrows(IllegalArgumentException.class,
            () -> dispatcher.publish(Optional.of(presentation("one", "paper-26.2"))));
    }

    private static RuntimePresentation presentation(String id, String target) {
        UUID packId = UUID.nameUUIDFromBytes(id.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        RuntimeResourcePackManifest pack = new RuntimeResourcePackManifest(
            packId,
            URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/" + id + ".zip"),
            "1".repeat(40),
            "2".repeat(64),
            42,
            true,
            "Theatron",
            46,
            new TreeSet<>(List.of("theatron:item/" + id)),
            Optional.empty());
        return new RuntimePresentation(
            "acquired-" + id, "a".repeat(64), target, "b".repeat(64), Optional.of(pack));
    }

    private static final class FakePlayer implements ResourcePackDispatcher.PlayerPort {
        private final List<UUID> requests = new ArrayList<>();
        private boolean connected = true;

        @Override public boolean connected() { return connected; }
        @Override public void request(RuntimeResourcePackManifest manifest) { requests.add(manifest.uuid()); }
        @Override public void remove(UUID packId) {}
    }
}
