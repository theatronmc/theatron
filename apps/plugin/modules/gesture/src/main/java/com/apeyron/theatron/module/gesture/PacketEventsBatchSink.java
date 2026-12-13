package com.apeyron.theatron.module.gesture;

import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.manager.protocol.ProtocolManager;
import com.github.retrooper.packetevents.protocol.player.User;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerBundle;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * PacketEvents 2.13 silent-write batch sink for every lane. It serializes every packet before the
 * first write and writes them as one bundle-delimited batch, and on a mid-batch accepted-write failure it closes
 * the bundle it already opened before flushing, so a partially written bundle never reaches the
 * client unterminated. Used by {@link TargetGesturePackets}.
 */
final class PacketEventsBatchSink {
    private final RuntimeBatchSessionFactory sessions;

    PacketEventsBatchSink() {
        this(PacketEventsBatchSink::openPacketEventsSession);
    }

    PacketEventsBatchSink(RuntimeBatchSessionFactory sessions) {
        this.sessions = Objects.requireNonNull(sessions, "sessions");
    }

    void send(PacketBatch packets) {
        RuntimeBatchSession session = sessions.open(packets.viewerId());
        List<List<Object>> prepared = prepareAll(session, packets.packets());
        int last = prepared.size() - 1;
        for (int packetIndex = 0; packetIndex < prepared.size(); packetIndex++) {
            List<Object> encoded = prepared.get(packetIndex);
            for (int encodedIndex = 0; encodedIndex < encoded.size(); encodedIndex++) {
                try {
                    session.writeSilently(encoded.get(encodedIndex));
                } catch (RuntimeException failure) {
                    if (packetIndex == 0 || packetIndex == last) {
                        discardAfter(session, prepared, packetIndex, encodedIndex, failure);
                        abort(session, failure);
                        throw failure;
                    }

                    discardPayloadAfter(session, prepared, packetIndex, encodedIndex, last, failure);
                    if (!writeClosingDelimiter(session, prepared.get(last), failure)) {
                        abort(session, failure);
                        throw failure;
                    }
                    flush(session, failure);
                    throw failure;
                }
            }
        }
        session.flush();
    }

    private static List<List<Object>> prepareAll(RuntimeBatchSession session,
        List<PacketWrapper<?>> packets) {
        ArrayList<List<Object>> prepared = new ArrayList<>(packets.size());
        try {
            for (PacketWrapper<?> packet : packets) {
                List<Object> encoded = List.copyOf(session.prepare(packet));
                if (encoded.isEmpty()) {
                    throw new IllegalStateException("packet serialization produced no payload");
                }
                prepared.add(encoded);
            }
            return List.copyOf(prepared);
        } catch (RuntimeException failure) {
            discardAll(session, prepared, failure);
            throw failure;
        }
    }

    private static boolean writeClosingDelimiter(RuntimeBatchSession session,
        List<Object> closingDelimiter, RuntimeException failure) {
        for (int index = 0; index < closingDelimiter.size(); index++) {
            try {
                session.writeSilently(closingDelimiter.get(index));
            } catch (RuntimeException closeFailure) {
                failure.addSuppressed(closeFailure);
                discardListAfter(session, closingDelimiter, index, failure);
                return false;
            }
        }
        return true;
    }

    private static void discardPayloadAfter(RuntimeBatchSession session,
        List<List<Object>> prepared, int packetIndex, int encodedIndex, int last,
        RuntimeException failure) {
        discardListAfter(session, prepared.get(packetIndex), encodedIndex, failure);
        for (int index = packetIndex + 1; index < last; index++) {
            discardAll(session, prepared.get(index), failure);
        }
    }

    private static void discardAfter(RuntimeBatchSession session,
        List<List<Object>> prepared, int packetIndex, int encodedIndex,
        RuntimeException failure) {
        discardListAfter(session, prepared.get(packetIndex), encodedIndex, failure);
        for (int index = packetIndex + 1; index < prepared.size(); index++) {
            discardAll(session, prepared.get(index), failure);
        }
    }

    private static void discardListAfter(RuntimeBatchSession session, List<Object> encoded,
        int encodedIndex, RuntimeException failure) {
        for (int index = encodedIndex + 1; index < encoded.size(); index++) {
            discard(session, encoded.get(index), failure);
        }
    }

    private static void discardAll(RuntimeBatchSession session, List<?> encoded,
        RuntimeException failure) {
        for (Object packet : encoded) {
            if (packet instanceof List<?> nested) {
                discardAll(session, nested, failure);
            } else {
                discard(session, packet, failure);
            }
        }
    }

    private static void discard(RuntimeBatchSession session, Object packet,
        RuntimeException failure) {
        try {
            session.discard(packet);
        } catch (RuntimeException discardFailure) {
            failure.addSuppressed(discardFailure);
        }
    }

    private static void flush(RuntimeBatchSession session, RuntimeException failure) {
        try {
            session.flush();
        } catch (RuntimeException flushFailure) {
            failure.addSuppressed(flushFailure);
        }
    }

    private static void abort(RuntimeBatchSession session, RuntimeException failure) {
        try {
            session.abort();
        } catch (RuntimeException abortFailure) {
            failure.addSuppressed(abortFailure);
        }
    }

    private static RuntimeBatchSession openPacketEventsSession(UUID viewerId) {
        ProtocolManager protocols = PacketEvents.getAPI().getProtocolManager();
        Object channel = protocols.getChannel(viewerId);
        User viewer = channel == null ? null : protocols.getUser(channel);
        if (viewer == null) throw new IllegalStateException("viewer is no longer connected");
        return new RuntimeBatchSession() {
            @Override public List<Object> prepare(PacketWrapper<?> packet) {
                return List.of(protocols.transformWrappers(packet, channel, true));
            }

            @Override public void writeSilently(Object packet) {
                protocols.writePacketSilently(channel, packet);
            }

            @Override public void discard(Object packet) {
                var buffers = PacketEvents.getAPI().getNettyManager().getByteBufOperator();
                if (buffers.refCnt(packet) > 0) buffers.release(packet);
            }

            @Override public void flush() { viewer.flushPackets(); }
            @Override public void abort() { viewer.closeConnection(); }
        };
    }

    @FunctionalInterface
    interface RuntimeBatchSessionFactory {
        RuntimeBatchSession open(UUID viewerId);
    }

    interface RuntimeBatchSession {
        List<Object> prepare(PacketWrapper<?> packet);
        /** Low-level PacketEvents 2.13 silent write of an already transformed payload. */
        void writeSilently(Object packet);
        void discard(Object packet);
        void flush();
        void abort();
    }

    record PacketBatch(UUID viewerId, List<PacketWrapper<?>> packets) {
        PacketBatch {
            Objects.requireNonNull(viewerId, "viewerId");
            packets = List.copyOf(Objects.requireNonNull(packets, "packets"));
            if (packets.size() < 3 || !(packets.getFirst() instanceof WrapperPlayServerBundle)
                || !(packets.getLast() instanceof WrapperPlayServerBundle)) {
                throw new IllegalArgumentException("packet batch must be enclosed by bundle delimiters");
            }
        }
    }
}
