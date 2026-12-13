package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import java.util.EnumMap;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class WorldGuardRegionIntegrationTest {
    @Test
    void publishesOnlyThePortableCuratedPolicyAlongsideRawObservation() {
        var states = new EnumMap<RegionPolicy.StateRule, RegionPolicy.State>(RegionPolicy.StateRule.class);
        states.put(RegionPolicy.StateRule.ITEM_DROP, RegionPolicy.State.DENY);
        var messages = new EnumMap<RegionPolicy.MessageRule, RegionPolicy.Message>(RegionPolicy.MessageRule.class);
        messages.put(RegionPolicy.MessageRule.ENTRY_TITLE, RegionPolicy.Message.custom("Arena"));
        RegionPolicy source = new RegionPolicy(states, RegionPolicy.GameMode.ADVENTURE,
            RegionPolicy.Weather.CLEAR, RegionPolicy.EntitySet.custom(List.of()),
            new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.DAMAGE, 1.5, 4, 2),
            RegionPolicy.PeriodicEffect.inherited(), messages);

        var encoded = WorldGuardRegionIntegration.policy(source);

        assertEquals("deny", encoded.get("itemDrop").getAsString());
        assertEquals("adventure", encoded.get("gameMode").getAsString());
        assertEquals(0, encoded.getAsJsonObject("denySpawn").getAsJsonArray("entities").size());
        assertEquals("damage", encoded.getAsJsonObject("periodicHealth").get("mode").getAsString());
        assertEquals("Arena", encoded.getAsJsonObject("entryTitle").get("text").getAsString());
        assertFalse(encoded.has("thirdPartyFlag"));
    }
}
