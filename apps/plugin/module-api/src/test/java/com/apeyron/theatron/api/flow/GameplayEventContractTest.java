package com.apeyron.theatron.api.flow;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

final class GameplayEventContractTest {
    @Test
    void occurrencesKeepTypedPrimitiveValuesAndRejectProviderObjects() {
        var occurrence = new GameplayEventSink.Occurrence(
            "occurrence-1", "item.consume", null, null, Map.of("amount", 2, "isMainHand", true));
        assertEquals(2, occurrence.values().get("amount"));
        assertEquals(true, occurrence.values().get("isMainHand"));
        assertThrows(UnsupportedOperationException.class, () -> occurrence.values().clear());
        assertThrows(IllegalArgumentException.class, () -> new GameplayEventSink.Occurrence(
            "occurrence-2", "item.consume", null, null, Map.of("stack", new Object())));
    }

}
