package com.apeyron.theatron.module.permissions;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PermissionCatalogSnapshotTest {
    @Test
    void mergesSourcesCaseInsensitivelyAndPromotesChildrenWithoutEmbeddingThem() {
        PermissionCatalogSnapshot snapshot = PermissionCatalogSnapshot.build(
            List.of(new PermissionCatalogSnapshot.RegisteredPermission(
                "Citizens.NPC.Use", "Use an NPC", "op",
                Map.of("citizens.npc.talk", true, "citizens.npc.select", true)
            )),
            List.of("citizens.npc.use", "essentials.fly")
        );

        assertEquals(4, snapshot.size());
        PermissionCatalogSnapshot.Item registered = snapshot.items().stream()
            .filter(item -> item.node().equals("Citizens.NPC.Use"))
            .findFirst().orElseThrow();
        assertEquals("Citizens.NPC.Use", registered.node());
        assertEquals(List.of("bukkit-registered", "provider-known"), registered.sources());
        assertEquals("Use an NPC", registered.description());
        assertEquals("op", registered.defaultValue());
        assertTrue(snapshot.items().stream().anyMatch(item -> item.node().equals("citizens.npc.talk")));
        assertTrue(snapshot.items().stream().anyMatch(item -> item.node().equals("citizens.npc.select")));
    }

    @Test
    void keepsChildrenAPluginDeclaredWithoutAValue() {
        Map<String, Boolean> children = new java.util.HashMap<>();
        children.put("plugin.child.valueless", null);
        children.put(null, true);
        children.put("plugin.child.granted", true);

        var permission = new PermissionCatalogSnapshot.RegisteredPermission(
            "plugin.parent", "", "op", children
        );
        children.clear(); // Bukkit's live map: the snapshot must own its copy.

        PermissionCatalogSnapshot snapshot = PermissionCatalogSnapshot.build(
            List.of(permission), List.of()
        );

        assertEquals(
            List.of("plugin.child.granted", "plugin.child.valueless", "plugin.parent"),
            snapshot.items().stream().map(PermissionCatalogSnapshot.Item::node).toList()
        );
    }

    @Test
    void revisionIsStableAcrossInputOrderAndChangesWithContent() {
        PermissionCatalogSnapshot first = PermissionCatalogSnapshot.build(
            List.of(), List.of("plugin.beta", "plugin.alpha")
        );
        PermissionCatalogSnapshot reordered = PermissionCatalogSnapshot.build(
            List.of(), List.of("plugin.alpha", "plugin.beta")
        );
        PermissionCatalogSnapshot changed = PermissionCatalogSnapshot.build(
            List.of(), List.of("plugin.alpha", "plugin.gamma")
        );

        assertEquals(first.revision(), reordered.revision());
        assertNotEquals(first.revision(), changed.revision());
    }

    @Test
    void pagesAreBoundedAndRejectInvalidIndexes() {
        PermissionCatalogSnapshot snapshot = PermissionCatalogSnapshot.build(
            List.of(), List.of("one", "two", "three", "four", "five")
        );

        assertEquals(2, snapshot.page(0, 2).size());
        assertEquals(1, snapshot.page(2, 2).size());
        assertEquals(List.of(), snapshot.page(3, 2));
    }

    @Test
    void boundsProviderMetadataBeforeItReachesTheGatewayParser() {
        PermissionCatalogSnapshot snapshot = PermissionCatalogSnapshot.build(
            List.of(new PermissionCatalogSnapshot.RegisteredPermission(
                "plugin.large", "d".repeat(700), "default-value".repeat(5), Map.of()
            )),
            List.of()
        );

        assertEquals(500, snapshot.items().getFirst().description().length());
        assertEquals(32, snapshot.items().getFirst().defaultValue().length());
    }
}
