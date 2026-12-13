package com.apeyron.theatron.api.ability;

import java.util.Locale;

/**
 * The one ability outcome vocabulary, shared by module contracts and gameplay packages (Sprint 133).
 * Only APPLIED — and PARTIAL where an ability explicitly says so — continues a program; every other
 * outcome ends the node that reported it. An outcome carries only the typed values that fit it: a
 * refusal never reports an amount.
 */
public enum AbilityOutcome {
    /** The whole effect committed. */
    APPLIED,
    /** Nothing was eligible: no target, or nothing left to change, such as a heal at full health. */
    NO_ELIGIBLE_TARGET,
    /** A protection, permission or policy decision refused the effect before any change. */
    DENIED,
    /** A charge, cooldown or other cost could not be paid; nothing changed. */
    INSUFFICIENT_RESOURCE,
    /** The observed actor, source or target is no longer current; nothing changed. */
    STALE,
    /** Cancellation or retirement stopped the work before it committed. */
    CANCELLED,
    /** The provider failed. No automatic retry or refund follows. */
    FAILED,
    /** Some bounded units committed and the rest were skipped; the ability reports both counts. */
    PARTIAL;

    /** Stable lowercase wire code, for example {@code no-eligible-target}. */
    public String code() { return name().toLowerCase(Locale.ROOT).replace('_', '-'); }
}
