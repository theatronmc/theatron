package com.apeyron.theatron.api;

/** A registration owned by a module and revoked by the kernel on disable. */
@FunctionalInterface
public interface Registration extends AutoCloseable {
    @Override
    void close();
}
