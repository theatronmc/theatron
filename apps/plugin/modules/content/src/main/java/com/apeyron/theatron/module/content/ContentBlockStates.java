package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.CustomBlockEventsContract;
import com.apeyron.theatron.api.content.CustomBlockStateContract;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Mode;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.block.data.BlockData;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.SortedMap;
import java.util.TreeMap;

import static com.apeyron.theatron.module.content.ContentContractValues.*;

/**
 * A block profile's states and light, as pure rules: the record's check, the contract's check, the parser and what a state places;
 * {@link ContentBlockStateChanges} changes a state and {@link ContentBlockLights} owns the light cells. A state overrides only a
 * stateful property the declared state names and nothing else changes (a trapdoor's {@code open} unless its native use or its
 * redstone policy already does; a bulb's or lamp's {@code lit}); a door's or slab's states change only their light. A state's
 * {@code light} (0–15) replaces the profile's; a backing that lights itself refuses one. A binding may {@code set} or
 * {@code toggle} a state; two transitions answering the same click are refused.
 */
final class ContentBlockStates {
    static final int MAX_STATES = CustomBlockStateContract.MAX_STATES;
    static final int MAX_LIGHT = 15;
    /** The only native properties a state may override, and only where the profile's declared state names them. */
    static final Set<String> STATEFUL = Set.of("lit", "open");
    private static final Set<String> STATE_FIELDS = Set.of("id", "state", "light");

    private ContentBlockStates() {}

    /** One profile state: its id, the native properties it overrides, and its own light, if any. */
    record State(String id, SortedMap<String, String> overrides, OptionalInt light) {
        State {
            if (id == null || !CustomBlockEventsContract.STATE_ID.matcher(id).matches()) throw new IllegalArgumentException("Invalid state id");
            overrides = Collections.unmodifiableSortedMap(new TreeMap<>(overrides));
            Objects.requireNonNull(light, "light");
            if (light.isPresent() && (light.getAsInt() < 0 || light.getAsInt() > MAX_LIGHT))
                throw new IllegalArgumentException("A state's light is between 0 and " + MAX_LIGHT);
        }
    }

    /** What a binding asks: {@code SET} a state, or {@code TOGGLE} between two. */
    record Transition(Mode mode, String state, Optional<String> other) {
        Transition {
            Objects.requireNonNull(mode, "mode");
            Objects.requireNonNull(state, "state");
            Objects.requireNonNull(other, "other");
            if ((mode == Mode.TOGGLE) != other.isPresent() || other.filter(state::equals).isPresent())
                throw new IllegalArgumentException("A toggle names two different states; a set names one");
        }

        /** The state to move to from {@code current}; empty when there is nothing to change or no side of a toggle is current. */
        Optional<String> from(String current) {
            if (mode == Mode.SET) return current.equals(state) ? Optional.empty() : Optional.of(state);
            if (current.equals(state)) return other;
            return current.equals(other.orElseThrow()) ? Optional.of(state) : Optional.empty();
        }
    }

    /** A profile's states, light and binding transitions; {@link #NONE} for a profile without. */
    record Definition(OptionalInt light, List<State> states, Optional<String> initial, Map<String, Transition> transitions) {
        static final Definition NONE = new Definition(OptionalInt.empty(), List.of(), Optional.empty(), Map.of());

        Definition {
            Objects.requireNonNull(light, "light");
            Objects.requireNonNull(initial, "initial");
            if (light.isPresent() && (light.getAsInt() < 0 || light.getAsInt() > MAX_LIGHT))
                throw new IllegalArgumentException("A block's light is between 0 and " + MAX_LIGHT);
            states = List.copyOf(states);
            if (states.size() > MAX_STATES) throw new IllegalArgumentException("At most " + MAX_STATES + " states");
            if (states.stream().map(State::id).distinct().count() != states.size())
                throw new IllegalArgumentException("Two states share an id");
            if (states.isEmpty() != initial.isEmpty())
                throw new IllegalArgumentException("Exactly a profile with states names its initial state");
            Set<String> ids = new HashSet<>();
            states.forEach(state -> ids.add(state.id()));
            if (initial.isPresent() && !ids.contains(initial.get()))
                throw new IllegalArgumentException("The initial state is one of the profile's states");
            transitions = Map.copyOf(transitions);
            for (Transition transition : transitions.values()) {
                if (!ids.contains(transition.state()) || transition.other().filter(other -> !ids.contains(other)).isPresent())
                    throw new IllegalArgumentException("A transition names the profile's own states");
            }
        }

        Optional<State> state(String id) {
            return states.stream().filter(state -> state.id().equals(id)).findFirst();
        }

        boolean stateful() { return !states.isEmpty(); }
    }

    /** Overrides only of stateful properties the declared state names and nothing else changes; no light where the backing lights. */
    static void requireRecord(ContentBlockProfile.Shape shape, Map<String, String> declared, ContentBlockProfile.NativeUse nativeUse,
                              ContentBlockPhysicsPolicy physics, List<ContentBlockProfile.Interaction> interactions, Definition definition) {
        boolean nativelyLit = declared.containsKey("lit");
        if (nativelyLit && (definition.light().isPresent() || definition.states().stream().anyMatch(state -> state.light().isPresent())))
            throw new IllegalArgumentException("A " + shape.wireName() + " block gives its light natively, from lit");
        for (State state : definition.states()) {
            for (var override : state.overrides().entrySet()) {
                String problem = overrideProblem(shape, override.getKey(), override.getValue(), declared, nativeUse, physics.redstone());
                if (problem != null) throw new IllegalArgumentException("State " + state.id() + ": " + problem);
            }
        }
        Map<String, ContentBlockProfile.Interaction> bindings = new LinkedHashMap<>();
        interactions.forEach(binding -> bindings.put(binding.id(), binding));
        if (!bindings.keySet().containsAll(definition.transitions().keySet()))
            throw new IllegalArgumentException("A transition belongs to one of the profile's interaction bindings");
        List<ContentBlockProfile.Interaction> changing = interactions.stream()
            .filter(binding -> definition.transitions().containsKey(binding.id())).toList();
        for (int first = 0; first < changing.size(); first++) {
            for (int second = first + 1; second < changing.size(); second++) {
                if (overlap(changing.get(first), changing.get(second)))
                    throw new IllegalArgumentException("Two bindings with transitions answer the same click: " + changing.get(first).id()
                        + ", " + changing.get(second).id());
            }
        }
    }

    private static String overrideProblem(ContentBlockProfile.Shape shape, String property, String value, Map<String, String> declared,
                                          ContentBlockProfile.NativeUse nativeUse, ContentBlockPhysicsPolicy.Redstone redstone) {
        // A door's or slab's properties are its placement's, its use's or its merge's: its states change only its light.
        if (shape == ContentBlockProfile.Shape.DOOR)
            return "a door's " + property + " never changes with a state: open is its native use's, the rest its placement's; a"
                + " door's states change only its light";
        if (shape == ContentBlockProfile.Shape.SLAB)
            return "a slab's " + property + " never changes with a state: type is its placement's and its merge's; a slab's"
                + " states change only its light";
        if (!STATEFUL.contains(property) || !declared.containsKey(property))
            return "it cannot override " + property + ": only a declared lit or open changes with a state";
        if (!ContentBlockShapes.DECLARED_VALUES.get(property).contains(value)) return "it cannot place " + property + "=" + value;
        if (property.equals("open") && nativeUse == ContentBlockProfile.NativeUse.ALLOW)
            return "its native use already opens and closes it";
        // Redstone a profile allows opens a trapdoor natively, so a state's open would contradict it. A bulb's lit is not this:
        // a bulb keeps its native redstone, and its instance's state is the one Content last set.
        if (property.equals("open") && redstone == ContentBlockPhysicsPolicy.Redstone.ALLOW)
            return "redstone already opens and closes it (physics.redstone allow)";
        return null;
    }

    /** Whether two bindings can answer one click: their clicks and their sneaking filters both overlap. */
    static boolean overlap(ContentBlockProfile.Interaction first, ContentBlockProfile.Interaction second) {
        boolean click = first.click() == ContentBlockProfile.Click.ANY || second.click() == ContentBlockProfile.Click.ANY
            || first.click() == second.click();
        boolean sneaking = first.sneaking() == ContentBlockProfile.Sneaking.ANY || second.sneaking() == ContentBlockProfile.Sneaking.ANY
            || first.sneaking() == second.sneaking();
        return click && sneaking;
    }

    static void validate(RuntimeResourceView resource, JsonObject config, String path, ContentBlockProfile.Shape shape)
        throws InvalidRuntimeResourceException {
        JsonObject declared = config.getAsJsonObject("state");
        boolean nativelyLit = declared.has("lit");
        String nativeUse = config.get("nativeUse").getAsString();
        // Physics, validated before this: whether redstone may open the backing.
        var redstone = ContentBlockPhysicsPolicy.parse(config).redstone();
        if (config.has("light")) {
            integer(resource, config, "light", path + ".light", 0, MAX_LIGHT);
            if (nativelyLit)
                throw invalid(resource, path + ".light", "a " + shape.wireName() + " block gives its light natively, from lit");
        }
        Set<String> ids = new HashSet<>();
        if (config.has("states")) {
            JsonArray states = array(resource, config, "states", path + ".states");
            if (states.size() > MAX_STATES) throw invalid(resource, path + ".states", "state limit exceeded");
            for (int index = 0; index < states.size(); index++) {
                String at = path + ".states[" + index + "]";
                JsonObject state = object(resource, states.get(index), at);
                rejectUnknown(resource, state, at, STATE_FIELDS);
                String id = string(resource, state, "id", at + ".id", 32);
                if (!CustomBlockEventsContract.STATE_ID.matcher(id).matches()) throw invalid(resource, at + ".id", "state id is not valid");
                if (!ids.add(id)) throw invalid(resource, at + ".id", "duplicate state id");
                JsonObject overrides = object(resource, state, "state", at + ".state");
                for (String property : overrides.keySet()) {
                    String value = string(resource, overrides, property, at + ".state." + property, 32);
                    Map<String, String> declaredValues = new TreeMap<>();
                    declared.keySet().forEach(name -> declaredValues.put(name, declared.get(name).getAsString()));
                    String problem = overrideProblem(shape, property, value, declaredValues,
                        nativeUse.equals("allow") ? ContentBlockProfile.NativeUse.ALLOW : ContentBlockProfile.NativeUse.DENY, redstone);
                    if (problem != null) throw invalid(resource, at + ".state." + property, "a state of a " + shape.wireName() + " block: " + problem);
                }
                if (state.has("light")) {
                    integer(resource, state, "light", at + ".light", 0, MAX_LIGHT);
                    if (nativelyLit)
                        throw invalid(resource, at + ".light", "a " + shape.wireName() + " block gives its light natively, from lit");
                }
            }
        }
        if (ids.isEmpty() && config.has("initialState"))
            throw invalid(resource, path + ".initialState", "only a profile with states names an initial state");
        if (!ids.isEmpty()) {
            if (!config.has("initialState")) throw invalid(resource, path + ".initialState", "a profile with states names its initial state");
            if (!ids.contains(string(resource, config, "initialState", path + ".initialState", 32)))
                throw invalid(resource, path + ".initialState", "the initial state is not one of the profile's states");
        }
        validateTransitions(resource, config, path, ids);
    }

    private static void validateTransitions(RuntimeResourceView resource, JsonObject config, String path, Set<String> ids)
        throws InvalidRuntimeResourceException {
        JsonArray interactions = config.getAsJsonArray("interactions");
        List<ContentBlockProfile.Interaction> changing = new ArrayList<>();
        List<String> paths = new ArrayList<>();
        for (int index = 0; index < interactions.size(); index++) {
            String at = path + ".interactions[" + index + "]";
            JsonObject binding = interactions.get(index).getAsJsonObject();
            if (!binding.has("set") && !binding.has("toggle")) continue;
            if (binding.has("set") && binding.has("toggle"))
                throw invalid(resource, at, "a binding sets one state or toggles two, not both");
            if (ids.isEmpty()) throw invalid(resource, at, "a binding changes state only on a profile with states");
            if (binding.has("set")) {
                if (!ids.contains(string(resource, binding, "set", at + ".set", 32)))
                    throw invalid(resource, at + ".set", "the state set is not one of the profile's states");
            } else {
                List<String> toggled = strings(resource, binding.get("toggle"), at + ".toggle", 2, 32);
                if (toggled.size() != 2 || toggled.get(0).equals(toggled.get(1)))
                    throw invalid(resource, at + ".toggle", "a toggle names two different states");
                if (!ids.containsAll(toggled)) throw invalid(resource, at + ".toggle", "a toggled state is not one of the profile's states");
            }
            changing.add(new ContentBlockProfile.Interaction(binding.get("id").getAsString(),
                ContentBlockProfile.Click.valueOf(binding.get("click").getAsString().toUpperCase(java.util.Locale.ROOT)),
                ContentBlockProfile.Sneaking.valueOf(binding.get("sneaking").getAsString().toUpperCase(java.util.Locale.ROOT))));
            paths.add(at);
        }
        for (int first = 0; first < changing.size(); first++) {
            for (int second = first + 1; second < changing.size(); second++) {
                if (overlap(changing.get(first), changing.get(second)))
                    throw invalid(resource, paths.get(second), "ambiguous: binding " + changing.get(first).id()
                        + " also changes state on the same click");
            }
        }
    }

    /** Reads what {@link #validate} accepted. */
    static Definition parse(JsonObject config) {
        OptionalInt light = config.has("light") ? OptionalInt.of(config.get("light").getAsInt()) : OptionalInt.empty();
        List<State> states = new ArrayList<>();
        if (config.has("states")) {
            for (JsonElement raw : config.getAsJsonArray("states")) {
                JsonObject state = raw.getAsJsonObject();
                SortedMap<String, String> overrides = new TreeMap<>();
                state.getAsJsonObject("state").entrySet().forEach(entry -> overrides.put(entry.getKey(), entry.getValue().getAsString()));
                states.add(new State(state.get("id").getAsString(), overrides,
                    state.has("light") ? OptionalInt.of(state.get("light").getAsInt()) : OptionalInt.empty()));
            }
        }
        Map<String, Transition> transitions = new LinkedHashMap<>();
        for (JsonElement raw : config.getAsJsonArray("interactions")) {
            JsonObject binding = raw.getAsJsonObject();
            String id = binding.get("id").getAsString();
            if (binding.has("set")) transitions.put(id, new Transition(Mode.SET, binding.get("set").getAsString(), Optional.empty()));
            if (binding.has("toggle")) {
                JsonArray toggled = binding.getAsJsonArray("toggle");
                transitions.put(id, new Transition(Mode.TOGGLE, toggled.get(0).getAsString(), Optional.of(toggled.get(1).getAsString())));
            }
        }
        return new Definition(light, states, config.has("initialState") ? Optional.of(config.get("initialState").getAsString())
            : Optional.empty(), transitions);
    }

    /** Whether the backing gives its light natively, from its declared {@code lit} (a bulb, a redstone lamp). */
    static boolean nativelyLit(ContentBlockProfile profile) { return profile.state().containsKey("lit"); }

    /** The state a placement puts an instance in: the initial state, or none for a profile without states. */
    static Optional<String> initial(ContentBlockProfile profile) { return profile.states().initial(); }

    /** The native properties an instance in {@code state} carries: the declared state and its overrides; null if not governed. */
    static Map<String, String> declared(ContentBlockProfile profile, Optional<String> state) {
        Definition definition = profile.states();
        if (!definition.stateful()) return state.isEmpty() ? profile.state() : null;
        State named = state.flatMap(definition::state).orElse(null);
        if (named == null) return null;
        Map<String, String> declared = new TreeMap<>(profile.state());
        declared.putAll(named.overrides());
        return declared;
    }

    /** What a placement declares: the profile's state with its initial state's overrides. */
    static Map<String, String> placedState(ContentBlockProfile profile) {
        return Objects.requireNonNull(declared(profile, initial(profile)), "initial state");
    }

    /** Whether {@code profile} still places {@code instance}: a state it declares, and the backing with its declared properties. */
    static boolean places(ContentBlockProfile profile, ContentBlockInstance instance) {
        Map<String, String> declared = declared(profile, instance.state());
        return declared != null && ContentBlockShapes.places(profile, declared, instance.fingerprint());
    }

    /** An instance's auxiliary light: none where the backing lights itself; else its state's, else the profile's. */
    static int light(ContentBlockProfile profile, Optional<String> state) {
        if (nativelyLit(profile)) return 0;
        OptionalInt own = state.flatMap(profile.states()::state).map(State::light).orElse(OptionalInt.empty());
        return own.isPresent() ? own.getAsInt() : profile.states().light().orElse(0);
    }

    /** The state a request or a binding moves {@code current} to: empty when the profile has no such state or nothing changes. */
    static Optional<State> target(Definition definition, Optional<String> current, Transition transition) {
        if (!definition.stateful() || current.isEmpty()) return Optional.empty();
        if (definition.state(transition.state()).isEmpty() || transition.other().flatMap(definition::state).isEmpty()
            && transition.other().isPresent()) return Optional.empty();
        return transition.from(current.get()).flatMap(definition::state);
    }

    /** What a change to {@code target} writes: the cell as it is now (neighbours' connections kept), with the state's overrides. */
    static BlockData data(BlockData observed, State target) {
        if (target.overrides().isEmpty()) return observed.clone();
        var parsed = ContentBlockShapes.Native.parse(observed.getAsString());
        SortedMap<String, String> properties = new TreeMap<>(parsed.properties());
        properties.putAll(target.overrides());
        return ContentBlockShapes.data(ContentBlockShapes.format(parsed.key(), properties));
    }

    /** What a changed instance records: its fingerprint with the state's overrides, from the record, never from the cell. */
    static String fingerprint(ContentBlockProfile profile, String before, State target) {
        if (ContentBlockSupportShapes.dependsOnSupport(profile.shape()) || target.overrides().isEmpty()) return before;
        var parsed = ContentBlockShapes.Native.parse(before);
        SortedMap<String, String> properties = new TreeMap<>(parsed.properties());
        properties.putAll(target.overrides());
        return ContentBlockShapes.format(parsed.key(), properties);
    }
}
