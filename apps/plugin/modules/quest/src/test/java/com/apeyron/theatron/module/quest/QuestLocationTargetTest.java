package com.apeyron.theatron.module.quest;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class QuestLocationTargetTest {
    @Test
    void parsesOnlyTheTwoSupportedWireKindsIntoATypedTarget() {
        QuestDefinition.LocationTarget poi = QuestDefinition.LocationTarget.fromWire("poi", "point:fontana");

        assertEquals(QuestDefinition.LocationKind.POI, poi.kind());
        assertEquals("point:fontana", poi.key());
        assertThrows(IllegalArgumentException.class,
            () -> QuestDefinition.LocationTarget.fromWire("spawn", "point:spawn"));
    }
}
