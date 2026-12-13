package com.apeyron.theatron.api.gesture;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Optional;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class SkinTextureTest {
    private static final String ID = "3b60a1f6d562f52aaebbf1434f1de147933a3affe0e764fa49ea057536623cd3";

    @Test
    void readsTheMojangTextureIdAndArmModelOfATexturesProperty() {
        assertEquals(Optional.of(new RenderTarget.SkinTexture(ID, "slim")), RenderTarget.SkinTexture.fromProperty(property(
            "{\"timestamp\":1,\"textures\":{\"SKIN\":{\"url\":\"http://textures.minecraft.net/texture/" + ID
                + "\",\"metadata\":{\"model\":\"slim\"}}}}")));
        assertEquals(Optional.of(new RenderTarget.SkinTexture(ID, "classic")), RenderTarget.SkinTexture.fromProperty(property(
            "{\"textures\":{\"SKIN\":{\"url\":\"https://textures.minecraft.net/texture/" + ID + "\"},\"CAPE\":{\"url\":\"x\"}}}")));
    }

    @Test
    void aPropertyWithoutAMojangHostedSkinWearsNone() {
        assertEquals(Optional.empty(), RenderTarget.SkinTexture.fromProperty(null));
        assertEquals(Optional.empty(), RenderTarget.SkinTexture.fromProperty(""));
        assertEquals(Optional.empty(), RenderTarget.SkinTexture.fromProperty("not base64!"));
        assertEquals(Optional.empty(), RenderTarget.SkinTexture.fromProperty(property("{\"textures\":{}}")));
        assertEquals(Optional.empty(), RenderTarget.SkinTexture.fromProperty(property(
            "{\"textures\":{\"SKIN\":{\"url\":\"https://skins.example.com/texture/" + ID + "\"}}}")));
        assertThrows(IllegalArgumentException.class, () -> new RenderTarget.SkinTexture("../" + ID, "classic"));
        assertThrows(IllegalArgumentException.class, () -> new RenderTarget.SkinTexture(ID, "wide"));
    }

    private static String property(String json) {
        return Base64.getEncoder().encodeToString(json.getBytes(StandardCharsets.UTF_8));
    }
}
