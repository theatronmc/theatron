package com.apeyron.theatron.module.gesture;

import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerBundle;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerDestroyEntities;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Direct unit coverage of {@link PacketEventsBatchSink}'s recoverable-write semantics, ported from
 * the deleted Sprint 88 evidence test ({@code V1_21_R3GestureTransportTest}) onto the class
 * production actually uses ({@link TargetGesturePackets}).
 */
final class PacketEventsBatchSinkTest {
    private static final UUID ALICE = UUID.fromString("00000000-0000-0000-0000-0000000000a1");

    @Test
    void ordinaryBatchWritesEveryPacketOnceAndFlushesOnce() {
        List<PacketWrapper<?>> batch = List.of(
            new WrapperPlayServerBundle(),
            new WrapperPlayServerDestroyEntities(1),
            new WrapperPlayServerBundle());
        FailingRuntimeSession session = new FailingRuntimeSession(Integer.MAX_VALUE, false);

        new PacketEventsBatchSink(viewer -> session).send(new PacketEventsBatchSink.PacketBatch(ALICE, batch));

        assertEquals(batch, session.written);
        assertEquals(1, session.flushes);
        assertEquals(0, session.aborts);
        assertTrue(session.discarded.isEmpty());
    }

    @Test
    void closesAnAcceptedPartialBundleBeforeFlushAndAbortsIfItCannot() {
        List<PacketWrapper<?>> batch = List.of(
            new WrapperPlayServerBundle(),
            new WrapperPlayServerDestroyEntities(1),
            new WrapperPlayServerDestroyEntities(2),
            new WrapperPlayServerDestroyEntities(3),
            new WrapperPlayServerBundle());
        FailingRuntimeSession recoverable = new FailingRuntimeSession(3, false);
        PacketEventsBatchSink sink = new PacketEventsBatchSink(viewer -> recoverable);

        assertThrows(IllegalStateException.class,
            () -> sink.send(new PacketEventsBatchSink.PacketBatch(ALICE, batch)));

        assertEquals(batch.size(), recoverable.prepared.size(),
            "every wrapper is serialized before the first channel write");
        assertEquals(2, recoverable.written.stream()
            .filter(WrapperPlayServerBundle.class::isInstance).count());
        assertTrue(recoverable.written.getLast() instanceof WrapperPlayServerBundle);
        assertEquals(1, recoverable.flushes);
        assertEquals(0, recoverable.aborts);
        assertEquals(1, recoverable.discarded.size(), "unwritten payload is released");

        FailingRuntimeSession unrecoverable = new FailingRuntimeSession(3, true);
        PacketEventsBatchSink aborting = new PacketEventsBatchSink(viewer -> unrecoverable);
        assertThrows(IllegalStateException.class,
            () -> aborting.send(new PacketEventsBatchSink.PacketBatch(ALICE, batch)));
        assertEquals(0, unrecoverable.flushes,
            "an unmatched delimiter is never flushed to the client");
        assertEquals(1, unrecoverable.aborts);
    }

    private static final class FailingRuntimeSession
        implements PacketEventsBatchSink.RuntimeBatchSession {
        private final int failAtWrite;
        private final boolean failRecovery;
        private final List<Object> prepared = new ArrayList<>();
        private final List<Object> written = new ArrayList<>();
        private final List<Object> discarded = new ArrayList<>();
        private int writes;
        private int flushes;
        private int aborts;

        private FailingRuntimeSession(int failAtWrite, boolean failRecovery) {
            this.failAtWrite = failAtWrite;
            this.failRecovery = failRecovery;
        }

        @Override public List<Object> prepare(PacketWrapper<?> packet) {
            prepared.add(packet);
            return List.of(packet);
        }

        @Override public void writeSilently(Object packet) {
            writes++;
            written.add(packet); // Simulate a channel that accepts and then reports failure.
            if (writes == failAtWrite || (failRecovery && writes == failAtWrite + 1)) {
                throw new IllegalStateException("simulated accepted channel write failure");
            }
        }

        @Override public void discard(Object packet) { discarded.add(packet); }
        @Override public void flush() { flushes++; }
        @Override public void abort() { aborts++; }
    }
}
