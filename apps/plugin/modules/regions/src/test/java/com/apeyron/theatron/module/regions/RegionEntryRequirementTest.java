package com.apeyron.theatron.module.regions;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RegionEntryRequirementTest {
    @Test
    void anySelectedRoleSatisfiesTheRoleGroup() {
        JsonObject config = JsonParser.parseString("""
            {"requiredRoleKeys":["vip","staff"]}
            """).getAsJsonObject();

        assertTrue(RegionRuntime.hasRequiredRole(playerWithRoles("staff"), config));
        assertFalse(RegionRuntime.hasRequiredRole(playerWithRoles("visitor"), config));
    }

    @Test
    void anEmptyRoleGroupAddsNoRequirement() {
        JsonObject config = JsonParser.parseString("""
            {"requiredRoleKeys":[]}
            """).getAsJsonObject();

        assertTrue(RegionRuntime.hasRequiredRole(playerWithRoles(), config));
    }

    private static Player playerWithRoles(String... roles) {
        Set<String> permissions = java.util.Arrays.stream(roles)
            .map(role -> "group." + role)
            .collect(java.util.stream.Collectors.toSet());
        return (Player) Proxy.newProxyInstance(
            Player.class.getClassLoader(),
            new Class<?>[] { Player.class },
            (proxy, method, args) -> method.getName().equals("hasPermission")
                && permissions.contains(String.valueOf(args[0]))
        );
    }
}
