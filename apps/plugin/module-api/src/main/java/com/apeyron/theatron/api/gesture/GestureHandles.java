package com.apeyron.theatron.api.gesture;

/** Factories for inert terminal handles used by typed provider outcomes. */
public final class GestureHandles {
    private GestureHandles() { }

    public static GestureHandle refused() {
        return new TerminalHandle(GestureHandle.Status.REFUSED);
    }

    public static GestureHandle completed() {
        return new TerminalHandle(GestureHandle.Status.COMPLETED);
    }

    private record TerminalHandle(GestureHandle.Status status) implements GestureHandle {
        @Override public void close() { }
    }
}
