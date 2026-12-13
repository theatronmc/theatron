package com.apeyron.theatron.plugin.link;

import com.apeyron.theatron.plugin.BuildIdentity;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class FramesHelloTest {

    @Test
    void declaresProtectedRuntimeCapabilityOnHello() throws Exception {
        Frames.Frame hello = Frames.parse(Frames.hello("0.2.0", "1.21.8", "Paper", 3));

        assertEquals(GatewayContract.HELLO, hello.type());
        assertEquals("0.2.0", hello.payload().get("pluginVersion").getAsString());
        assertEquals(BuildIdentity.target(), hello.payload().get("pluginTarget").getAsString());
        assertEquals(7, hello.payload().get("extensionRuntimeAbi").getAsInt());
        assertEquals(
            GatewayContract.PROTECTED_RUNTIME_CAPABILITY,
            hello.payload().getAsJsonArray("runtimeCapabilities").get(0).getAsString());
        assertTrue(hello.payload().getAsJsonArray("runtimeCapabilities").asList().stream()
            .anyMatch(value -> GatewayContract.EXTENSION_GRAPH_RUNTIME_CAPABILITY.equals(value.getAsString())));
        assertTrue(hello.payload().getAsJsonArray("runtimeCapabilities").asList().stream()
            .anyMatch(value -> GatewayContract.MAP_VIEWPORT_CAPABILITY.equals(value.getAsString())));
        assertTrue(hello.payload().getAsJsonArray("runtimeCapabilities").asList().stream()
            .anyMatch(value -> GatewayContract.REGION_CATALOG_CAPABILITY.equals(value.getAsString())));
        assertTrue(hello.payload().getAsJsonArray("runtimeCapabilities").asList().stream()
            .anyMatch(value -> "theatron:server-file-changes.v1".equals(value.getAsString())));
        assertFalse(hello.payload().getAsJsonArray("runtimeCapabilities").asList().stream()
            .anyMatch(value -> GatewayContract.LOCAL_DEVELOPMENT_CAPABILITY.equals(value.getAsString())));
    }

    @Test
    void declaresLocalDevelopmentCapabilityOnlyWhenLocalModeIsEnabled() throws Exception {
        Frames.Frame hello = Frames.parse(
            Frames.hello("0.2.0", "1.21.4", "Paper", 0, null, true));

        assertTrue(hello.payload().getAsJsonArray("runtimeCapabilities").asList().stream()
            .anyMatch(value -> GatewayContract.LOCAL_DEVELOPMENT_CAPABILITY.equals(value.getAsString())));
    }

    @Test
    void rejectsAForwardCompatiblePaperRuntimeWhenItsExactTargetDiffers() {
        assertThrows(IllegalStateException.class,
            () -> BuildIdentity.assertRuntimeMinecraftVersion("not-" + BuildIdentity.minecraftVersion()));
    }
}
