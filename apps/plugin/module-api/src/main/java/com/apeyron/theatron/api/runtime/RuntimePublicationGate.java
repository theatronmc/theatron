package com.apeyron.theatron.api.runtime;

import com.apeyron.theatron.api.MainThreadCall.CheckedRunnable;

import java.util.Objects;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.function.Supplier;

/** Shared generation gate for atomic publication and lock-free-looking capability reads. */
public final class RuntimePublicationGate {
    private static final ReentrantReadWriteLock LOCK = new ReentrantReadWriteLock(true);

    private RuntimePublicationGate() {}

    public static <T> T read(Supplier<T> reader) {
        Objects.requireNonNull(reader, "runtime reader");
        var lock = LOCK.readLock();
        lock.lock();
        try { return reader.get(); }
        finally { lock.unlock(); }
    }

    public static void publish(CheckedRunnable publisher) throws Exception {
        Objects.requireNonNull(publisher, "runtime publisher");
        var lock = LOCK.writeLock();
        lock.lock();
        try { publisher.run(); }
        finally { lock.unlock(); }
    }
}
