package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.gesture.RenderTarget;
import java.io.ByteArrayInputStream;
import java.nio.ByteBuffer;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import javax.imageio.ImageIO;

/**
 * Dresses Gesture Targets in their own skins (ADR-0112). A texture is downloaded and decoded off
 * the main thread once, then sampled through the active pack's UV index. Decoded skins are cached
 * by texture id, which Mojang content-addresses, so a cached skin is never stale.
 */
final class GestureSkins {
    private static final int CACHED_SKINS = 256;
    private static final long PNG_SIGNATURE = 0x89504E470D0A1A0AL;
    private final GestureSkinSource source;
    private final AsyncExecutor async;
    private final Map<String, int[]> decoded = new LinkedHashMap<>(16, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, int[]> eldest) { return size() > CACHED_SKINS; }
    };

    GestureSkins(GestureSkinSource source, AsyncExecutor async) {
        this.source = source;
        this.async = async;
    }

    /** Completes off the main thread; fails when the texture cannot be read or is not a 64×64 skin. */
    CompletableFuture<List<SkinIndex.Dressed>> dress(RenderTarget.SkinTexture texture, SkinIndex index) {
        var result = new CompletableFuture<List<SkinIndex.Dressed>>();
        async.execute(() -> {
            try {
                result.complete(index.dress(pixels(texture.textureId()), "slim".equals(texture.model())));
            } catch (Exception | LinkageError failure) {
                result.completeExceptionally(failure);
            }
        });
        return result;
    }

    private int[] pixels(String textureId) throws Exception {
        synchronized (decoded) {
            int[] cached = decoded.get(textureId);
            if (cached != null) return cached;
        }
        int[] pixels = decode(source.read(textureId));
        synchronized (decoded) { decoded.put(textureId, pixels); }
        return pixels;
    }

    /**
     * ARGB pixels of a 64×64 PNG, row by row. The header is checked before decoding, so no image
     * of another size is ever inflated. A legacy 64×32 skin is converted the way the client does it
     * ({@link #upgradeLegacy}), so the performer wears the colors every viewer already sees.
     */
    static int[] decode(byte[] png) throws java.io.IOException {
        ByteBuffer header = ByteBuffer.wrap(png);
        if (png.length < 24 || header.getLong(0) != PNG_SIGNATURE || header.getInt(16) != 64
            || header.getInt(20) != 64 && header.getInt(20) != 32)
            throw new IllegalArgumentException("A Gesture skin must be a 64x64 or legacy 64x32 PNG, got "
                + (png.length < 24 ? "no PNG header" : header.getInt(16) + "x" + header.getInt(20)));
        int height = header.getInt(20);
        var image = ImageIO.read(new ByteArrayInputStream(png));
        if (image == null || image.getWidth() != 64 || image.getHeight() != height)
            throw new IllegalArgumentException("A Gesture skin PNG does not decode to its declared size");
        int[] pixels = image.getRGB(0, 0, 64, height, null, 0, 64);
        return height == 32 ? upgradeLegacy(pixels) : pixels;
    }

    /**
     * The client's legacy conversion (vanilla {@code SkinTextureDownloader.processLegacySkin}):
     * the 64×32 image becomes the top half, the left leg and arm are mirrored from the right ones,
     * the base layers are made opaque, and a fully opaque hat is cleared (Notch's transparency rule).
     * The new bottom half starts transparent, so the sleeve and pants overlays stay empty.
     */
    static int[] upgradeLegacy(int[] legacy) {
        if (legacy.length != 64 * 32) throw new IllegalArgumentException("A legacy skin is 64x32");
        int[] skin = new int[64 * 64];
        System.arraycopy(legacy, 0, skin, 0, legacy.length);
        mirror(skin, 4, 16, 16, 32, 4, 4);
        mirror(skin, 8, 16, 16, 32, 4, 4);
        mirror(skin, 0, 20, 24, 32, 4, 12);
        mirror(skin, 4, 20, 16, 32, 4, 12);
        mirror(skin, 8, 20, 8, 32, 4, 12);
        mirror(skin, 12, 20, 16, 32, 4, 12);
        mirror(skin, 44, 16, -8, 32, 4, 4);
        mirror(skin, 48, 16, -8, 32, 4, 4);
        mirror(skin, 40, 20, 0, 32, 4, 12);
        mirror(skin, 44, 20, -8, 32, 4, 12);
        mirror(skin, 48, 20, -16, 32, 4, 12);
        mirror(skin, 52, 20, -8, 32, 4, 12);
        opaque(skin, 0, 0, 32, 16);
        clearIfOpaque(skin, 32, 0, 64, 32);
        opaque(skin, 0, 16, 64, 32);
        opaque(skin, 16, 48, 48, 64);
        return skin;
    }

    /** Copies a width×height block by the offset, flipped horizontally (vanilla {@code copyRect}). */
    private static void mirror(int[] skin, int x, int y, int dx, int dy, int width, int height) {
        for (int row = 0; row < height; row++)
            for (int column = 0; column < width; column++)
                skin[(y + dy + row) * 64 + x + dx + width - 1 - column] = skin[(y + row) * 64 + x + column];
    }

    private static void opaque(int[] skin, int x0, int y0, int x1, int y1) {
        for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) skin[y * 64 + x] |= 0xFF000000;
    }

    /** Legacy skins without transparency painted the hat opaque; the client then shows no hat. */
    private static void clearIfOpaque(int[] skin, int x0, int y0, int x1, int y1) {
        for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) if (skin[y * 64 + x] >>> 24 < 128) return;
        for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) skin[y * 64 + x] &= 0x00FFFFFF;
    }
}
