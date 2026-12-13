package com.apeyron.theatron.module.conversation;

import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

import java.io.InputStreamReader;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ConversationModulePackagingTest {
    @Test
    void theCoreAsksUiForPromptsAndNeedsNoPacketProvider() {
        var resource = ConversationModulePackagingTest.class.getClassLoader()
            .getResourceAsStream("theatron-module.yml");
        var descriptor = YamlConfiguration.loadConfiguration(new InputStreamReader(resource));

        assertEquals(java.util.List.of("ui"), descriptor.getStringList("requires-modules"));
        assertTrue(descriptor.getMapList("requires-providers").isEmpty());
        assertEquals(java.util.List.of(), descriptor.getStringList("soft-depends-plugins"));
        assertFalse(descriptor.getStringList("provides").contains("conversation-surface"));
        assertTrue(descriptor.getStringList("provides").contains("conversation"));
    }
}
