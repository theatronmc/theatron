package com.apeyron.theatron.module.citizens;

import org.bukkit.scoreboard.Team;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Glow lives in Citizens' own NPC team. The glow teams earlier releases left on the main scoreboard
 * are recognised so they can be unregistered whole: emptying them entry by entry is the packet that
 * disconnected players whose client held the name in Citizens' team.
 */
final class CitizensV2ProviderScoreboardTest {
    @Test
    void recognisesTheNpcsOwnLegacyGlowTeamEvenWhenEmpty() {
        assertTrue(CitizensV2Provider.isLegacyGlowTeam(team("thn1", Set.of()), "thn1", "guard"));
    }

    @Test
    void recognisesAnotherLegacyGlowTeamHoldingTheNpc() {
        assertTrue(CitizensV2Provider.isLegacyGlowTeam(team("thn2", Set.of("guard")), "thn1", "guard"));
    }

    @Test
    void leavesTeamsThatAreNotLegacyGlowTeamsAlone() {
        assertFalse(CitizensV2Provider.isLegacyGlowTeam(team("CIT-guard", Set.of("guard")), "thn1", "guard"));
        assertFalse(CitizensV2Provider.isLegacyGlowTeam(team("thp_admin", Set.of("guard")), "thn1", "guard"));
        assertFalse(CitizensV2Provider.isLegacyGlowTeam(team("thn2", Set.of("other")), "thn1", "guard"));
        assertFalse(CitizensV2Provider.isLegacyGlowTeam(team("thn2", Set.of()), "thn1", null));
    }

    private static Team team(String name, Set<String> entries) {
        return (Team) Proxy.newProxyInstance(Team.class.getClassLoader(), new Class<?>[] { Team.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getName" -> name;
                case "hasEntry" -> entries.contains((String) args[0]);
                default -> null;
            });
    }
}
