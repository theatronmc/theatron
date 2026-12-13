package com.apeyron.theatron.module.citizens;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class CitizensSkinApplicationTest {
    @Test
    void appliesMojangAccountAfterClearingPreviousState() {
        Operations operations = new Operations("none");

        CitizensV2Provider.applySkin(operations, "Notch", "", "", "");

        assertEquals(List.of("clear", "mojang:Notch", "persist:mojang:notch"), operations.calls);
    }

    @Test
    void replacesMojangAccountWithPersistentSignedTexture() {
        Operations operations = new Operations("mojang:notch");

        CitizensV2Provider.applySkin(operations, "Notch", "texture-a", "signature-a", "catalog-a");

        assertEquals(List.of(
            "clear",
            "signed:signed:catalog-a:signature-a:texture-a",
            "persist:signed:catalog-a"
        ), operations.calls);
    }

    @Test
    void replacesSignedTextureWithMojangAccount() {
        Operations operations = new Operations("signed:catalog-a");

        CitizensV2Provider.applySkin(operations, "Jeb_", "", "", "");

        assertEquals(List.of("clear", "mojang:Jeb_", "persist:mojang:jeb_"), operations.calls);
    }

    @Test
    void replacesOneSignedTextureWithAnother() {
        Operations operations = new Operations("signed:catalog-a");

        CitizensV2Provider.applySkin(operations, "", "texture-b", "signature-b", "catalog-b");

        assertEquals(List.of(
            "clear",
            "signed:signed:catalog-b:signature-b:texture-b",
            "persist:signed:catalog-b"
        ), operations.calls);
    }

    @Test
    void identicalContentIdentityIsANoOp() {
        Operations operations = new Operations("signed:catalog-a");

        CitizensV2Provider.applySkin(operations, "", "texture-a", "signature-a", "catalog-a");

        assertEquals(List.of(), operations.calls);
    }

    @Test
    void invalidSelectionClearsAPreviouslyAppliedSkin() {
        Operations operations = new Operations("signed:catalog-a");

        CitizensV2Provider.applySkin(operations, "x", "", "", "");

        assertEquals(List.of("clear", "persist:none"), operations.calls);
    }

    @Test
    void readinessDoesNotDependOnTheExternalMojangProfileService() {
        assertTrue(CitizensV2Provider.skinMaterializationReady(
            "mojang:notch", false, "mojang:notch", ""));
        assertFalse(CitizensV2Provider.skinMaterializationReady(
            "mojang:notch", false, "mojang:other", ""));
        assertFalse(CitizensV2Provider.skinMaterializationReady(
            "signed:catalog-a", true, "signed:catalog-a", ""));
        assertTrue(CitizensV2Provider.skinMaterializationReady(
            "signed:catalog-a", true, "signed:catalog-a", "texture-a"));
    }

    private static final class Operations implements CitizensV2Provider.SkinOperations {
        private final String current;
        private final List<String> calls = new ArrayList<>();

        private Operations(String current) {
            this.current = current;
        }

        @Override public Object currentIdentity() { return current; }
        @Override public void clearTexture() { calls.add("clear"); }
        @Override public void applySigned(String identity, String signature, String texture) {
            calls.add("signed:" + identity + ":" + signature + ":" + texture);
        }
        @Override public void applyMojang(String account) { calls.add("mojang:" + account); }
        @Override public void persistIdentity(String identity) { calls.add("persist:" + identity); }
    }
}
