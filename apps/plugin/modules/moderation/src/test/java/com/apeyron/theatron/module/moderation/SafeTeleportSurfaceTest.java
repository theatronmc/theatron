package com.apeyron.theatron.module.moderation;

import org.junit.jupiter.api.Test;
import org.bukkit.HeightMap;
import org.bukkit.World;

import java.lang.reflect.Proxy;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class SafeTeleportSurfaceTest {
    @Test
    void landsOneBlockAboveBukkitsMotionBlockingSurface() {
        AtomicReference<HeightMap> selected = new AtomicReference<>();
        World world = (World) Proxy.newProxyInstance(World.class.getClassLoader(), new Class<?>[] { World.class },
            (proxy, method, args) -> {
                if (method.getName().equals("getHighestBlockYAt") && args != null && args.length == 3) {
                    selected.set((HeightMap) args[2]);
                    return 70;
                }
                return null;
            });

        int y = ModerationRuntime.surfaceLandingY(world, 12, -4);

        assertEquals(71, y);
        assertEquals(HeightMap.MOTION_BLOCKING_NO_LEAVES, selected.get());
    }
}
