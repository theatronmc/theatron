package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureIds;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class GestureProviderContractTest {
    @Test
    void keepsTheatronGestureIdsInTheBundledAssetNamespace() {
        assertTrue(GestureIds.isValid("theatron:talk"));
        assertTrue(GestureIds.isBundledAsset("theatron:talk"));
        assertTrue(GestureIds.isValid("author:wave"));
        assertFalse(GestureIds.isBundledAsset("author:wave"));
        assertFalse(GestureIds.isValid("theatron:"));
        assertFalse(GestureIds.isValid("Talk"));
    }
}
