package com.apeyron.theatron.plugin.provisioning;

import java.math.BigInteger;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The never-downgrade rule for adopted providers (ADR-0147 §4). It protects only the OPERATOR's
 * own bytes: a jar Theatron staged for an earlier Set is replaced by any different pin, a rollback
 * to an older Set included.
 *
 * <p>A version orders by its leading dotted numbers ({@code 2.11.3}, a leading {@code v} ignored),
 * then, when those are equal and BOTH carry one, by build number ({@code -b1246}, {@code b1246},
 * {@code build 1246}, {@code #1246}). Numbers of any length compare exactly. Anything else — no
 * leading number, or equal numbers with a build on one side only — is incomparable, and an
 * incomparable pin never replaces the operator's own build.
 */
final class ProviderVersions {
    private static final Pattern NUMBERS = Pattern.compile("^[vV]?(\\d+(?:\\.\\d+)*)");
    private static final Pattern BUILD = Pattern.compile("(?:\\bb|build[ -]?|#)(\\d+)\\b");

    private ProviderVersions() {}

    /** Negative, zero or positive as {@code a} is older, equal or newer; empty when incomparable. */
    static Optional<Integer> compare(String a, String b) {
        if (a == null || b == null) return Optional.empty();
        Matcher left = NUMBERS.matcher(a.trim());
        Matcher right = NUMBERS.matcher(b.trim());
        if (!left.find() || !right.find()) return Optional.empty();
        String[] l = left.group(1).split("\\.");
        String[] r = right.group(1).split("\\.");
        for (int i = 0; i < Math.max(l.length, r.length); i++) {
            BigInteger x = i < l.length ? new BigInteger(l[i]) : BigInteger.ZERO;
            BigInteger y = i < r.length ? new BigInteger(r[i]) : BigInteger.ZERO;
            int order = x.compareTo(y);
            if (order != 0) return Optional.of(Integer.signum(order));
        }
        Optional<BigInteger> leftBuild = build(a);
        Optional<BigInteger> rightBuild = build(b);
        if (leftBuild.isPresent() && rightBuild.isPresent()) {
            return Optional.of(Integer.signum(leftBuild.get().compareTo(rightBuild.get())));
        }
        if (leftBuild.isEmpty() && rightBuild.isEmpty()) return Optional.of(0);
        return Optional.empty();
    }

    /**
     * Whether the pinned version may replace the present jar.
     *
     * @param presentStagedByTheatron the present jar's bytes are ones Theatron staged from an
     *                                earlier Set (not the operator's own build)
     */
    static boolean pinReplaces(String pinned, String present, boolean presentStagedByTheatron) {
        if (presentStagedByTheatron) return true;
        try {
            return compare(pinned, present).map(order -> order > 0).orElse(false);
        } catch (RuntimeException unparseable) {
            // A version is never worth failing a batch over; the operator's jar stays.
            return false;
        }
    }

    private static Optional<BigInteger> build(String version) {
        Matcher matcher = BUILD.matcher(version);
        return matcher.find() ? Optional.of(new BigInteger(matcher.group(1))) : Optional.empty();
    }
}
