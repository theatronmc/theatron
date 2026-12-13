package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

final class TargetResourcePackAdapterTest {

    @Test
    void sendsTheVerifiedManifestThroughThePaperApi() {
        AtomicReference<Object[]> request = new AtomicReference<>();
        Player player = (Player) Proxy.newProxyInstance(
            Player.class.getClassLoader(),
            new Class<?>[] {Player.class},
            (ignored, method, arguments) -> {
                if (method.getName().equals("addResourcePack")) request.set(arguments);
                return method.getReturnType().isPrimitive() ? primitiveDefault(method.getReturnType()) : null;
            });
        UUID packId = UUID.randomUUID();
        RuntimeResourcePackManifest manifest = new RuntimeResourcePackManifest(
            packId,
            URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/fixture.zip"),
            "12".repeat(20),
            "34".repeat(32),
            42,
            true,
            "Theatron",
            46,
            new TreeSet<>(List.of("theatron:item/fixture")),
            Optional.empty());

        TargetResourcePackAdapter.send(player, manifest);

        Object[] arguments = request.get();
        assertNotNull(arguments);
        assertEquals(packId, arguments[0]);
        assertEquals(manifest.uri().toString(), arguments[1]);
        assertArrayEquals(java.util.HexFormat.of().parseHex(manifest.minecraftSha1()), (byte[]) arguments[2]);
        assertEquals(manifest.prompt(), arguments[3]);
        assertEquals(true, arguments[4]);
    }

    private static Object primitiveDefault(Class<?> type) {
        if (type == boolean.class) return false;
        if (type == char.class) return '\0';
        if (type == byte.class) return (byte) 0;
        if (type == short.class) return (short) 0;
        if (type == int.class) return 0;
        if (type == long.class) return 0L;
        if (type == float.class) return 0F;
        if (type == double.class) return 0D;
        return null;
    }
}
