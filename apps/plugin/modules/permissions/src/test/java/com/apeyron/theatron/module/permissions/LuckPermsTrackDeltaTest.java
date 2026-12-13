package com.apeyron.theatron.module.permissions;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class LuckPermsTrackDeltaTest {
    @Test
    void preservesTheCommonPrefixAndMutatesOnlyTheChangedSuffix() {
        var delta = LuckPermsPermissionProvider.trackDelta(
            List.of("pro", "ultra", "elite"), List.of("pro", "plus", "elite"));

        assertEquals(List.of("elite", "ultra"), delta.remove());
        assertEquals(List.of("plus", "elite"), delta.append());
    }

    @Test
    void unchangedTrackProducesNoProviderMutation() {
        var delta = LuckPermsPermissionProvider.trackDelta(List.of("pro", "ultra"), List.of("pro", "ultra"));

        assertEquals(List.of(), delta.remove());
        assertEquals(List.of(), delta.append());
    }
}
