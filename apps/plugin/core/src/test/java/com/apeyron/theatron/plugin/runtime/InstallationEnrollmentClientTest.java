package com.apeyron.theatron.plugin.runtime;

import org.junit.jupiter.api.Test;
import com.google.gson.JsonObject;
import java.lang.reflect.InvocationTargetException;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class InstallationEnrollmentClientTest {
    @Test
    void retriesThrottleTimeoutAndServerFailures() {
        assertTrue(InstallationEnrollmentClient.retryableStatus(408));
        assertTrue(InstallationEnrollmentClient.retryableStatus(425));
        assertTrue(InstallationEnrollmentClient.retryableStatus(429));
        assertTrue(InstallationEnrollmentClient.retryableStatus(503));
        assertFalse(InstallationEnrollmentClient.retryableStatus(400));
        assertFalse(InstallationEnrollmentClient.retryableStatus(409));
    }

    @Test
    void honorsBoundedRetryAfterValues() {
        Instant now = Instant.parse("2026-09-05T12:00:00Z");
        assertEquals(3_000L, InstallationEnrollmentClient.retryAfterMillis("3", now));
        assertEquals(5_000L, InstallationEnrollmentClient.retryAfterMillis(
            "Sat, 5 Sep 2026 12:00:05 GMT", now));
        assertEquals(300_000L, InstallationEnrollmentClient.retryAfterMillis("9999", now));
        assertEquals(1_000L, InstallationEnrollmentClient.retryAfterMillis("invalid", now));
    }
    @Test
    void malformedEnrollmentResponseHasAnEnglishPlayerSafeReason() throws Exception {
        var method = InstallationEnrollmentClient.class.getDeclaredMethod(
            "string", JsonObject.class, String.class);
        method.setAccessible(true);

        InvocationTargetException wrapped = assertThrows(InvocationTargetException.class,
            () -> method.invoke(null, new JsonObject(), "serverToken"));

        assertEquals("Theatron returned an incomplete response: serverToken is missing.",
            wrapped.getCause().getMessage());
    }
}
