package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.HashMap;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class GestureSkinsTest {
    @Test void decodesA64By64SkinAndRefusesEverythingElseBeforeInflatingIt() throws Exception {
        int[] pixels = GestureSkins.decode(png(64, 64, 0x80336699));
        assertEquals(64 * 64, pixels.length);
        assertEquals(0x80336699, pixels[64 * 63 + 63]);
        assertEquals(64 * 64, GestureSkins.decode(png(64, 32, 0xFF336699)).length, "a legacy skin is converted, not refused");
        assertThrows(IllegalArgumentException.class, () -> GestureSkins.decode(png(64, 16, 0xFF336699)));
        assertThrows(IllegalArgumentException.class, () -> GestureSkins.decode(png(128, 128, 0xFF336699)));
        assertThrows(IllegalArgumentException.class, () -> GestureSkins.decode(new byte[] { 1, 2, 3 }));
    }

    @Test void readsATextureOnceAndDressesItForEitherArmModel() throws Exception {
        Map<String, Integer> reads = new HashMap<>();
        byte[] skin = png(0xFF336699);
        var skins = new GestureSkins(id -> { reads.merge(id, 1, Integer::sum); return skin; }, Runnable::run);
        var classic = skins.dress(new RenderTarget.SkinTexture("abc123", "classic"), SkinIndexTest.synthetic()).get();
        var slim = skins.dress(new RenderTarget.SkinTexture("abc123", "slim"), SkinIndexTest.synthetic()).get();
        assertEquals(Map.of("abc123", 1), reads, "a decoded skin is reused; Mojang texture ids are content-addressed");
        assertEquals(0x336699, classic.getFirst().colors()[0]);
        assertTrue(slim.stream().anyMatch(bone -> bone.itemModel().contains("/slim/")));
        var unreadable = new GestureSkins(id -> { throw new java.io.IOException("unreachable"); }, Runnable::run)
            .dress(new RenderTarget.SkinTexture("dead", "classic"), SkinIndexTest.synthetic());
        assertTrue(unreadable.isCompletedExceptionally());
    }

    @Test void convertsALegacySkinTheWayTheClientDoes() throws Exception {
        var image = new BufferedImage(64, 32, BufferedImage.TYPE_INT_ARGB);
        for (int y = 0; y < 32; y++) for (int x = 0; x < 64; x++) image.setRGB(x, y, 0xFF000000 | x << 16 | y << 8);
        image.setRGB(10, 10, 0x00123456);                                    // a transparent face pixel
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "png", bytes);
        int[] skin = GestureSkins.decode(bytes.toByteArray());
        assertEquals(0xFF000000 | 4 << 16 | 20 << 8, skin[52 * 64 + 23], "left leg front mirrors the right leg front");
        assertEquals(0xFF000000 | 7 << 16 | 31 << 8, skin[63 * 64 + 20]);
        assertEquals(0xFF000000 | 44 << 16 | 20 << 8, skin[52 * 64 + 39], "left arm front mirrors the right arm front");
        assertEquals(0xFF123456, skin[10 * 64 + 10], "base layers are opaque");
        assertEquals(0, skin[5 * 64 + 40] >>> 24, "a fully opaque legacy hat is cleared");
        assertEquals(0, skin[50 * 64 + 2] >>> 24, "the new pants overlay stays empty");
        assertEquals(0, skin[50 * 64 + 50] >>> 24, "the new sleeve overlay stays empty");
        image.setRGB(40, 5, 0x00FFFFFF);                                     // a hat with transparency is kept
        bytes.reset();
        ImageIO.write(image, "png", bytes);
        assertEquals(0xFF000000 | 41 << 16 | 5 << 8, GestureSkins.decode(bytes.toByteArray())[5 * 64 + 41]);
    }

    static byte[] png(int argb) throws Exception { return png(64, 64, argb); }

    static byte[] png(int width, int height, int argb) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) image.setRGB(x, y, argb);
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "png", bytes);
        return bytes.toByteArray();
    }
}
