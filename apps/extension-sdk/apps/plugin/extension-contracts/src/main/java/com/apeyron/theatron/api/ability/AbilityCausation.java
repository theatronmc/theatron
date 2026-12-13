package com.apeyron.theatron.api.ability;

import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.InvocationCause;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * Local causation of gameplay work (Sprint 133). A chain starts at depth zero with a native
 * observation; each event an ability operation generates is one level deeper. A frame names the
 * Item and binding whose work is running; a generated frame also names the ability that produced
 * it. {@code generators} lists, oldest first, the ability that generated each level of this chain,
 * and survives admission, so work anywhere down a chain knows which abilities it descends from.
 * Frames live on the server thread only: the owning module makes one current around the call
 * that admits work, and the Extension host carries it to every later step of that work.
 */
public record AbilityCausation(UUID chainId, int depth, Optional<String> ability,
                               Optional<RuntimeResourceReference> item, Optional<String> binding,
                               List<String> generators) {
    /** Deepest generated level. An ability that would generate a deeper event refuses with no effect. */
    public static final int MAX_DEPTH = 4;
    private static final Pattern ID = Pattern.compile("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}");

    public AbilityCausation {
        Objects.requireNonNull(chainId, "chainId"); Objects.requireNonNull(ability, "ability");
        Objects.requireNonNull(item, "item"); Objects.requireNonNull(binding, "binding");
        generators = List.copyOf(Objects.requireNonNull(generators, "generators"));
        if (depth < 0 || depth > MAX_DEPTH) throw new IllegalArgumentException("Causation depth must be between 0 and " + MAX_DEPTH);
        if (depth == 0 && ability.isPresent()) throw new IllegalArgumentException("A native root names no generating ability");
        ability.ifPresent(id -> {
            if (!ID.matcher(id).matches()) throw new IllegalArgumentException("Namespaced ability ID required");
        });
        binding.ifPresent(id -> {
            if (id.isBlank() || id.length() > 128) throw new IllegalArgumentException("Binding ID must be 1-128 characters");
        });
        if (generators.size() > depth) throw new IllegalArgumentException("A chain has at most one generator per level");
        for (String generator : generators)
            if (!ID.matcher(generator).matches()) throw new IllegalArgumentException("Namespaced generator ID required");
        if (ability.isPresent() && (generators.isEmpty() || !generators.getLast().equals(ability.get())))
            throw new IllegalArgumentException("A generated frame's ability is the newest generator of its chain");
    }

    /** A frame whose known lineage is only its own generating ability, if any. */
    public AbilityCausation(UUID chainId, int depth, Optional<String> ability,
                            Optional<RuntimeResourceReference> item, Optional<String> binding) {
        this(chainId, depth, ability, item, binding, ability.map(List::of).orElse(List.of()));
    }

    /** A native observation starts a new chain. */
    public static AbilityCausation root(RuntimeResourceReference item, Optional<String> binding) {
        return new AbilityCausation(UUID.randomUUID(), 0, Optional.empty(), Optional.of(item), binding, List.of());
    }

    /** True for the frame of an ability operation, whose events are generated rather than native. */
    public boolean generated() { return ability.isPresent(); }

    /** True when {@code generator} generated any level of this chain, this one included. */
    public boolean descendsFrom(String generator) { return generators.contains(generator); }

    /** The frame of work this observation admits: same chain, depth and lineage, the admitting Item and binding. */
    public AbilityCausation admitting(RuntimeResourceReference admittedItem, Optional<String> admittedBinding) {
        return new AbilityCausation(chainId, depth, Optional.empty(), Optional.of(admittedItem), admittedBinding, generators);
    }

    /** The frame of events {@code generator} produces from this work, or empty beyond {@link #MAX_DEPTH}. */
    public Optional<AbilityCausation> generate(String generator) {
        if (depth >= MAX_DEPTH) return Optional.empty();
        var lineage = new ArrayList<>(generators); lineage.add(generator);
        return Optional.of(new AbilityCausation(chainId, depth + 1, Optional.of(generator), item, binding, lineage));
    }

    /** The frame current on this thread; empty outside any Sprint 133 work. */
    public static Optional<AbilityCausation> current() {
        return InvocationCause.current() instanceof AbilityCausation causation ? Optional.of(causation) : Optional.empty();
    }

    /** Runs {@code operation} inside {@code causation}; every exit restores the enclosing frame. */
    public static <T> T within(AbilityCausation causation, Supplier<T> operation) {
        return InvocationCause.within(Objects.requireNonNull(causation, "causation"), operation);
    }
}
