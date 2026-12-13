package com.apeyron.theatron.module.citizens;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

final class NpcEntityTypeCatalogTest {
    @Test
    void sharedManifestIsCompleteAndMatchesPaper1214() {
        assertEquals("paper-1.21.4-v1", NpcEntityTypeCatalog.version());
        assertEquals("1.21.4", NpcEntityTypeCatalog.minecraftVersion());
        assertEquals("310f60d3d567401a41e193494db8c07acd41453713427d11337a3b6243209859",
            NpcEntityTypeCatalog.hash());
        assertEquals(84, NpcEntityTypeCatalog.descriptors().size());
        assertDoesNotThrow(NpcEntityTypeCatalog::assertSupportedByPaperRuntime);
    }

    @Test
    void manifestContainsLivingCharactersButNoSceneObjects() {
        assertTrue(NpcEntityTypeCatalog.keys().contains("minecraft:cat"));
        assertTrue(NpcEntityTypeCatalog.keys().contains("minecraft:player"));
        assertFalse(NpcEntityTypeCatalog.keys().contains("minecraft:armor_stand"));
        assertFalse(NpcEntityTypeCatalog.keys().contains("minecraft:item_display"));
    }
}
