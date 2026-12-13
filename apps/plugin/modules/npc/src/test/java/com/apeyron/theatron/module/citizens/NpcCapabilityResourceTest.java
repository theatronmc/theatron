package com.apeyron.theatron.module.citizens;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.Set;
import com.apeyron.theatron.api.npc.NpcProvider.PropertyValue;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import org.bukkit.ChatColor;

final class NpcCapabilityResourceTest {
    @Test void javaRuntimeParserLoadsAllCanonicalRowsIncludingFinalOptionalCell() throws Exception {
        Method load = NpcCapabilityReporter.class.getDeclaredMethod("loadDescriptors");
        load.setAccessible(true);
        assertEquals(272, ((List<?>) load.invoke(null)).size());
    }

    @Test void glowIsAnExecutableCapabilityWithAllMinecraftTeamColors() {
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.appearance.glow"));
        assertEquals(ChatColor.GREEN, CitizensV2Provider.glowColor("green"));
        assertEquals(ChatColor.DARK_PURPLE, CitizensV2Provider.glowColor("dark-purple"));
        assertEquals(ChatColor.LIGHT_PURPLE, CitizensV2Provider.glowColor("pink"));
        assertEquals(null, CitizensV2Provider.glowColor("#12ff44"));
    }

    @Test void playerScaleIsTheOnlyExecutableScaleCapabilityAndDoesNotPromiseHitboxControls() throws Exception {
        String[] scale = capabilityRow("theatron:npc.appearance.scale");

        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains(scale[0]));
        assertEquals("minecraft:player", scale[7]);
        assertFalse(scale[1].toLowerCase().contains("larghezza"));
        assertFalse(scale[1].toLowerCase().contains("altezza"));
        assertFalse(scale[1].toLowerCase().contains("offset"));
    }

    @Test void logicalOwnerIsReportedAsAnExecutablePersistentProperty() {
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.identity.owner"));
    }

    @Test void sneakPoseIsReportedAsAnExecutablePaper121Capability() {
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.animation.sneak"));
    }

    @Test void controllableRidingIsReportedAsAnExecutableCitizensCapability() {
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.physics.controllable"));
    }

    @Test void clickAndRuntimeHookFlowEntriesAreReportedOnlyWhenCitizensDispatchesThem() {
        Set<String> hooks = Set.of(
            "theatron:npc.interaction.right-click", "theatron:npc.interaction.left-click",
            "theatron:npc.interaction.proximity", "theatron:npc.event.collision",
            "theatron:npc.event.damage-dealt", "theatron:npc.event.teleport",
            "theatron:npc.event.navigation-started", "theatron:npc.event.navigation-stuck"
        );
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.containsAll(hooks));
    }

    @Test void executableRuntimeKeysAreOnlyAProvenSubsetOfTheCanonicalCatalog() throws Exception {
        int catalogRows = 0;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
            getClass().getResourceAsStream("/npc-capabilities.tsv"), StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null;) {
                if (line.isBlank() || line.startsWith("#")) continue;
                catalogRows++;
            }
        }
        assertEquals(272, catalogRows);
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.size() < catalogRows);
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.entity.cat-ocelot.variant-sit-collar"));
        assertTrue(!NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.display.scale"));
        assertTrue(!NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.armor-stand.head"));
        assertTrue(!NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.combat.melee-ranged"));
    }

    @Test void persistentNpcMetadataIsReadAsAnObjectBeforeStringConversion() throws Exception {
        Class<?> metadataStore = Class.forName("net.citizensnpcs.api.npc.MetadataStore");
        Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
        Object data = Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[] { metadataStore },
            (proxy, method, args) -> switch (method.getName()) {
                case "has" -> true;
                case "get" -> "point:amed";
                default -> null;
            }
        );
        Object npc = Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[] { npcType },
            (proxy, method, args) -> method.getName().equals("data") ? data : null
        );
        Method read = CitizensV2Provider.class.getDeclaredMethod("dataString", npcType, String.class);
        read.setAccessible(true);
        assertEquals("point:amed", read.invoke(null, npc, "theatron.v2-placement"));
    }

    @Test void handsAndArmorAreMergedBeforeWritingTheCitizensEquipmentTrait() {
        JsonObject hands = new JsonObject();
        hands.addProperty("hand", "minecraft:diamond_sword");
        JsonObject armor = new JsonObject();
        armor.addProperty("head", "minecraft:diamond_helmet");
        JsonObject merged = CitizensV2Provider.combinedEquipment(Map.of(
            "theatron:npc.equipment.hands", new PropertyValue("object", hands),
            "theatron:npc.equipment.armor", new PropertyValue("object", armor)
        ));
        assertEquals("minecraft:diamond_sword", merged.get("hand").getAsString());
        assertEquals("minecraft:diamond_helmet", merged.get("head").getAsString());
        assertTrue(merged.get("offhand").isJsonNull());
        assertTrue(merged.get("chest").isJsonNull());
    }

    @Test void Paper121RuntimeCoversTheCompleteCanonicalCapabilityContract() {
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.navigation.minimum-distance"));
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.navigation.stop-distance"));
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.navigation.waypoints"));
        assertTrue(NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.orientation.look-target"));
        assertTrue(!NpcRuntimeCapabilityRegistry.EXECUTABLE_KEYS.contains("theatron:npc.navigation.flocking.alignment"));
    }

    private String[] capabilityRow(String key) throws Exception {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
            getClass().getResourceAsStream("/npc-capabilities.tsv"), StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null;) {
                if (!line.isBlank() && !line.startsWith("#") && line.startsWith(key + "\t")) return line.split("\\t", -1);
            }
        }
        throw new AssertionError("Missing NPC capability row " + key);
    }
}
