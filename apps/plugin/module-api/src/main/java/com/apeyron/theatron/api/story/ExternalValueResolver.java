package com.apeyron.theatron.api.story;

import java.util.Optional;
import java.util.UUID;

/** Fallible, read-only bridge for low-frequency semantic values outside Story State. */
public interface ExternalValueResolver {
    enum Failure { UNAVAILABLE_PROVIDER, UNRESOLVED_TOKEN, INVALID_VALUE, DISABLED_BINDING, CIRCUIT_OPEN }
    record Result(StoryValues.Value value, Failure failure) {
        public static Result value(StoryValues.Value value) { return new Result(value, null); }
        public static Result failure(Failure failure) { return new Result(null, failure); }
        public boolean available() { return value != null; }
    }
    Optional<StoryValues.ValueType> typeOf(String externalKey);
    Result resolve(UUID playerId, String externalKey);
}
