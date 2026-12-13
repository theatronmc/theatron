package com.apeyron.theatron.module.gesture;

import java.net.URI;

/** Reads the PNG of one Mojang skin texture by id (ADR-0112); tests replace it. */
@FunctionalInterface
interface GestureSkinSource {
    /** A 64×64 skin PNG is a few kilobytes; anything near this bound is not a skin. */
    long MAX_BYTES = 64 * 1024;

    byte[] read(String textureId) throws Exception;

    /** Mojang's texture host only, over HTTPS: a forged profile can name an id, never a URL. */
    static GestureSkinSource mojang() {
        return textureId -> BoundedHttps.read(URI.create("https://textures.minecraft.net/texture/" + textureId), MAX_BYTES, -1);
    }
}
