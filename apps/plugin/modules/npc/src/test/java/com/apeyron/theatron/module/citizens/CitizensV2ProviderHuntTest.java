package com.apeyron.theatron.module.citizens;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * A hunting guard on patrol walks between waypoints most of the time. It used to look for targets
 * only while standing still, so a mob passing it mid-route was ignored.
 */
final class CitizensV2ProviderHuntTest {
    @Test void aPatrolOrWanderDoesNotStopTheHunt() {
        assertTrue(CitizensV2Provider.mayHuntWhileMoving(true, false));
    }

    @Test void aWalkAFlowOrderedIsNotInterrupted() {
        assertFalse(CitizensV2Provider.mayHuntWhileMoving(true, true));
        assertFalse(CitizensV2Provider.mayHuntWhileMoving(false, true));
    }

    @Test void movementThatIsNeitherKeepsWaiting() {
        assertFalse(CitizensV2Provider.mayHuntWhileMoving(false, false));
    }
}
