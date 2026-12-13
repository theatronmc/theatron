package com.apeyron.theatron.module.content;

/** Refuses event-thread access when the durable backpack store cannot honestly accept work. */
final class ContentBackpackStoreUnavailable extends IllegalStateException {
    /**
     * STARTING resolves on its own; FAILED will not; CLOSING refuses writes the drain could no longer
     * make durable; FAILING refuses a new session for one container whose writes keep failing, since
     * anything admitted there would exist only in memory.
     */
    enum Reason { STARTING, FAILED, CLOSING, FAILING }

    private final Reason reason;

    ContentBackpackStoreUnavailable(Reason reason) {
        super(switch (reason) {
            case STARTING -> "backpack state store is not ready";
            case FAILED -> "backpack state store failed to start";
            case CLOSING -> "backpack state store is closing";
            case FAILING -> "backpack writes are failing";
        });
        this.reason = reason;
    }

    Reason reason() {
        return reason;
    }
}
