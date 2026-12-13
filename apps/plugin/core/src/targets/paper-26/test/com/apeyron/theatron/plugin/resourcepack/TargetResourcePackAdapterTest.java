package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import net.kyori.adventure.audience.Audience;
import net.kyori.adventure.resource.ResourcePackStatus;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.util.List;
import java.util.ArrayList;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class TargetResourcePackAdapterTest {

    @Test
    void requestReportsClientResultsAndPreservesOtherPacks() {
        RuntimeResourcePackManifest manifest = manifest();
        List<ResourcePackDispatcher.ClientStatus> statuses = new ArrayList<>();

        var request = TargetResourcePackAdapter.request(manifest, (ignored, status) -> statuses.add(status));
        request.callback().packEventReceived(manifest.uuid(), ResourcePackStatus.ACCEPTED, Audience.empty());
        request.callback().packEventReceived(manifest.uuid(), ResourcePackStatus.DOWNLOADED, Audience.empty());
        request.callback().packEventReceived(
            manifest.uuid(), ResourcePackStatus.SUCCESSFULLY_LOADED, Audience.empty());

        assertFalse(request.replace());
        assertEquals(List.of(
            ResourcePackDispatcher.ClientStatus.ACCEPTED,
            ResourcePackDispatcher.ClientStatus.DOWNLOADED,
            ResourcePackDispatcher.ClientStatus.SUCCESSFULLY_LOADED), statuses);
    }

    private static RuntimeResourcePackManifest manifest() {
        return new RuntimeResourcePackManifest(
            UUID.randomUUID(),
            URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/callback.zip"),
            "1".repeat(40), "2".repeat(64), 42, true, "Theatron", 74,
            new TreeSet<>(List.of("theatron:item/callback")), Optional.empty());
    }
}
