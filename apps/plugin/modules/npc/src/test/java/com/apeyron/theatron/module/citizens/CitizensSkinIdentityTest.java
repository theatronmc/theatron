package com.apeyron.theatron.module.citizens;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class CitizensSkinIdentityTest {
    @Test
    void signedTextureWinsAndUsesStableContentIdentity() {
        assertEquals("signed:catalog-hash", CitizensV2Provider.skinIdentity("Notch", "texture", "catalog-hash"));
        assertEquals("signed:ab7dd51b", CitizensV2Provider.skinIdentity("Notch", "texture", ""));
    }

    @Test
    void mojangIdentityIsCaseInsensitiveAndInvalidAccountsClearSkin() {
        assertEquals("mojang:notch", CitizensV2Provider.skinIdentity("Notch", "", ""));
        assertEquals("none", CitizensV2Provider.skinIdentity("x", "", ""));
    }
}
