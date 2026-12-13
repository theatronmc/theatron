package com.apeyron.theatron.module.ui;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;

import java.util.ArrayList;
import org.junit.jupiter.api.Test;

final class PacketChatTransportFailureTest {
    @Test
    void failureAtTheFirstPacketCallbackOperationIsReportedOnce() {
        var failures = new ArrayList<Throwable>();
        var transport = new PacketChatTransport(failures::add);

        transport.onPacketSend(null);

        assertEquals(1, failures.size());
        assertSame(NullPointerException.class, failures.getFirst().getClass());
    }

    @Test
    void packetCallbackLinkageFailureIsReportedOnceToTheOwningModuleContainment() {
        var failures = new ArrayList<Throwable>();
        var failure = new NoSuchMethodError("changed PacketEvents API");

        PacketChatTransport.runSafely(() -> { throw failure; }, failures::add);

        assertEquals(1, failures.size());
        assertSame(failure, failures.getFirst());
    }
}
