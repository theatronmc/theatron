package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.CustomBlockStateContract.Mode;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.TreeMap;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static com.apeyron.theatron.module.content.ContentBlockProfileContractTest.BULB;
import static com.apeyron.theatron.module.content.ContentBlockProfileContractTest.STONE;
import static com.apeyron.theatron.module.content.ContentBlockProfileContractTest.TRAPDOOR;
import static com.apeyron.theatron.module.content.ContentBlockProfileContractTest.blockItem;
import static com.apeyron.theatron.module.content.ContentBlockProfileContractTest.shaped;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Sprint 134 Ticket 10: a profile's states, light and binding transitions at the plugin's contract, parser and record. */
final class ContentBlockStatesContractTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final String TOGGLE = "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"toggle\":[\"closed\",\"open\"]}";
    private static final String SET = "{\"id\":\"knock\",\"click\":\"left\",\"sneaking\":\"any\",\"set\":\"closed\"}";
    private static final String STATES = "\"states\":[{\"id\":\"closed\",\"state\":{\"open\":\"false\"}},"
        + "{\"id\":\"open\",\"state\":{\"open\":\"true\"},\"light\":9}],\"initialState\":\"closed\"";
    /** A trapdoor with two states, toggled by a right click and shut by a left one; lit at 9 while open. */
    static final String HATCH = with(bindings(TRAPDOOR, SET + "," + TOGGLE), STATES);
    /** A redstone lamp backing a fixed full block: its only property, lit, is the states'. */
    static final String LAMP = with(shaped("full", "fixed", "minecraft:redstone_lamp", "{\"lit\":\"false\"}"),
        "\"states\":[{\"id\":\"off\",\"state\":{\"lit\":\"false\"}},{\"id\":\"on\",\"state\":{\"lit\":\"true\"}}],\"initialState\":\"off\"");

    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    /** {@code config} with these fields added. */
    static String with(String config, String fields) { return config.substring(0, config.length() - 1) + "," + fields + "}"; }

    /** {@code config} with these interaction bindings. */
    static String bindings(String config, String bindings) {
        return config.replace("\"interactions\":[]", "\"interactions\":[" + bindings + "]");
    }

    private static ContentBlockProfile parse(String config) throws Exception {
        return ContentRuntimeFixture.parse(blockItem(config)).capability(KEY, ContentBlockProfile.class).orElseThrow();
    }

    @Test
    void statesLightAndTransitionsParseIntoTheProfileAndChangeItsRevision() throws Exception {
        ContentBlockProfile hatch = parse(HATCH);
        ContentBlockStates.Definition states = hatch.states();
        assertEquals(OptionalInt.empty(), states.light());
        assertEquals(List.of(new ContentBlockStates.State("closed", new TreeMap<>(Map.of("open", "false")), OptionalInt.empty()),
            new ContentBlockStates.State("open", new TreeMap<>(Map.of("open", "true")), OptionalInt.of(9))), states.states());
        assertEquals(Optional.of("closed"), states.initial());
        assertEquals(Map.of("use", new ContentBlockStates.Transition(Mode.TOGGLE, "closed", Optional.of("open")),
            "knock", new ContentBlockStates.Transition(Mode.SET, "closed", Optional.empty())), states.transitions());
        assertNotEquals(parse(TRAPDOOR).revision(), hatch.revision(), "states are part of the profile");

        // What a state places: the declared state with its overrides; its light, else the profile's, else none.
        assertEquals(Map.of("open", "false", "powered", "false", "waterlogged", "false"), ContentBlockStates.placedState(hatch));
        assertEquals("true", ContentBlockStates.declared(hatch, Optional.of("open")).get("open"));
        assertNull(ContentBlockStates.declared(hatch, Optional.of("ajar")), "a state the profile does not declare");
        assertNull(ContentBlockStates.declared(hatch, Optional.empty()), "an instance without a state under a profile with states");
        assertEquals(9, ContentBlockStates.light(hatch, Optional.of("open")));
        assertEquals(0, ContentBlockStates.light(hatch, Optional.of("closed")));
        ContentBlockProfile glowing = parse(with(STONE, "\"light\":12"));
        assertEquals(12, ContentBlockStates.light(glowing, Optional.empty()));
        assertEquals(Map.of(), ContentBlockStates.placedState(glowing));
        // A state that omits its light keeps the profile's; 0 turns it off.
        ContentBlockProfile lantern = parse(with(STONE, "\"light\":12,\"states\":[{\"id\":\"dim\",\"state\":{}},"
            + "{\"id\":\"off\",\"state\":{},\"light\":0}],\"initialState\":\"dim\""));
        assertEquals(12, ContentBlockStates.light(lantern, Optional.of("dim")));
        assertEquals(0, ContentBlockStates.light(lantern, Optional.of("off")));

        // The transitions move a state; a toggle whose instance is in neither state, or a set to the current one, does not.
        var use = states.transitions().get("use");
        assertEquals("open", ContentBlockStates.target(states, Optional.of("closed"), use).orElseThrow().id());
        assertEquals("closed", ContentBlockStates.target(states, Optional.of("open"), use).orElseThrow().id());
        assertTrue(ContentBlockStates.target(states, Optional.of("closed"), states.transitions().get("knock")).isEmpty());
        assertTrue(ContentBlockStates.target(states, Optional.empty(), use).isEmpty());
        assertTrue(ContentBlockStates.target(states, Optional.of("closed"),
            new ContentBlockStates.Transition(Mode.SET, "ajar", Optional.empty())).isEmpty());
    }

    @Test
    void aRedstoneLampIsTheOneLitFullBackingAndItsLightIsItsNativeLit() throws Exception {
        ContentBlockProfile lamp = parse(LAMP);
        assertEquals(Map.of("lit", "false"), lamp.state());
        assertTrue(ContentBlockStates.nativelyLit(lamp));
        assertEquals(0, ContentBlockStates.light(lamp, Optional.of("on")), "a lamp owns no light cell");
        assertEquals(java.util.Set.of("minecraft:redstone_lamp"), ContentBlockShapes.LIT_FULL_BACKINGS);
        assertTrue(ContentBlockStates.nativelyLit(parse(BULB)));
        assertDoesNotThrow(() -> parse(shaped("full", "fixed", "minecraft:redstone_lamp", "{\"lit\":\"true\"}")));
    }

    @Test
    void theContractRefusesEveryInvalidStateLightAndTransition() throws Exception {
        String seventeen = "\"states\":[" + IntStream.range(0, 17).mapToObj(index -> "{\"id\":\"s" + index + "\",\"state\":{}}")
            .collect(Collectors.joining(",")) + "],\"initialState\":\"s0\"";
        String two = "\"states\":[{\"id\":\"off\",\"state\":{}},{\"id\":\"on\",\"state\":{}}],\"initialState\":\"off\"";
        String[][] cases = {
            {with(STONE, "\"light\":16"), "config.light"},
            {with(STONE, "\"light\":-1"), "config.light"},
            {with(STONE, "\"light\":\"12\""), "config.light"},
            {with(STONE, "\"light\":1.5"), "config.light"},
            {with(BULB, "\"light\":12"), "config.light"},
            {with(LAMP, "\"light\":12"), "config.light"},
            {with(STONE, "\"states\":{}"), "config.states"},
            {with(STONE, seventeen), "config.states"},
            {with(STONE, "\"states\":[1],\"initialState\":\"a\""), "config.states[0]"},
            {with(STONE, "\"states\":[{\"id\":\"a\",\"state\":{},\"glow\":1}],\"initialState\":\"a\""), "config.states[0].glow"},
            {with(STONE, "\"states\":[{\"id\":\"A\",\"state\":{}}],\"initialState\":\"A\""), "config.states[0].id"},
            {with(STONE, "\"states\":[{\"id\":\"a\",\"state\":{}},{\"id\":\"a\",\"state\":{}}],\"initialState\":\"a\""), "config.states[1].id"},
            {with(STONE, "\"states\":[{\"id\":\"a\"}],\"initialState\":\"a\""), "config.states[0].state"},
            {with(STONE, "\"states\":[{\"id\":\"a\",\"state\":{},\"light\":16}],\"initialState\":\"a\""), "config.states[0].light"},
            {LAMP.replace("{\"lit\":\"true\"}}", "{\"lit\":\"true\"},\"light\":15}"), "config.states[1].light"},
            {with(TRAPDOOR, "\"states\":[{\"id\":\"a\",\"state\":{\"powered\":\"false\"}}],\"initialState\":\"a\""), "config.states[0].state.powered"},
            {with(TRAPDOOR, "\"states\":[{\"id\":\"a\",\"state\":{\"lit\":\"true\"}}],\"initialState\":\"a\""), "config.states[0].state.lit"},
            {with(STONE, "\"states\":[{\"id\":\"a\",\"state\":{\"lit\":\"true\"}}],\"initialState\":\"a\""), "config.states[0].state.lit"},
            {with(TRAPDOOR, "\"states\":[{\"id\":\"a\",\"state\":{\"open\":\"ajar\"}}],\"initialState\":\"a\""), "config.states[0].state.open"},
            {with(TRAPDOOR.replace("\"nativeUse\":\"deny\"", "\"nativeUse\":\"allow\""),
                "\"states\":[{\"id\":\"a\",\"state\":{\"open\":\"true\"}}],\"initialState\":\"a\""), "config.states[0].state.open"},
            {with(STONE, "\"states\":[{\"id\":\"a\",\"state\":{}}]"), "config.initialState"},
            {with(STONE, "\"states\":[{\"id\":\"a\",\"state\":{}}],\"initialState\":\"b\""), "config.initialState"},
            {with(STONE, "\"initialState\":\"a\""), "config.initialState"},
            {with(bindings(STONE, "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"set\":\"lit\"}"), two), "config.interactions[0].set"},
            {with(bindings(STONE, "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"toggle\":[\"on\",\"on\"]}"), two),
                "config.interactions[0].toggle"},
            {with(bindings(STONE, "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"toggle\":[\"on\",\"off\",\"on\"]}"), two),
                "config.interactions[0].toggle"},
            {with(bindings(STONE, "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"toggle\":[\"on\",\"lit\"]}"), two),
                "config.interactions[0].toggle"},
            {with(bindings(STONE, "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"set\":\"on\",\"toggle\":[\"on\",\"off\"]}"), two),
                "config.interactions[0]"},
            {bindings(STONE, "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"set\":\"on\"}"), "config.interactions[0]"},
            {with(bindings(STONE, "{\"id\":\"a\",\"click\":\"any\",\"sneaking\":\"standing\",\"set\":\"on\"},"
                + "{\"id\":\"b\",\"click\":\"right\",\"sneaking\":\"any\",\"set\":\"off\"}"), two), "config.interactions[1]"},
            {with(bindings(STONE, "{\"id\":\"use\",\"click\":\"right\",\"sneaking\":\"any\",\"flip\":true}"), two), "config.interactions[0].flip"},
            {shaped("full", "fixed", "minecraft:redstone_lamp", "{}"), "config.state"},
            {shaped("full", "fixed", "minecraft:stone", "{\"lit\":\"false\"}"), "config.state.lit"},
            {shaped("full", "fixed", "minecraft:redstone_ore", "{\"lit\":\"false\"}"), "config.backing"},
        };
        for (String[] invalid : cases) {
            String config = invalid[0];
            JsonObject fixture = blockItem(config);
            String message = assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(fixture), config)
                .getMessage();
            assertTrue(message.matches(".*body\\.capabilities\\[0]\\." + Pattern.quote(invalid[1]) + ":.*"), config + " -> " + message);
        }
        // Two bindings with transitions on clicks that never meet are not ambiguous.
        assertDoesNotThrow(() -> parse(with(bindings(STONE, "{\"id\":\"a\",\"click\":\"left\",\"sneaking\":\"any\",\"set\":\"on\"},"
            + "{\"id\":\"b\",\"click\":\"right\",\"sneaking\":\"sneaking\",\"set\":\"off\"},"
            + "{\"id\":\"c\",\"click\":\"right\",\"sneaking\":\"standing\",\"toggle\":[\"on\",\"off\"]}"), two)));
    }

    @Test
    void theRecordRefusesWhatTheContractRefusesWithoutTheTarget() throws Exception {
        ContentBlockProfile hatch = parse(HATCH);
        var closed = new ContentBlockStates.State("closed", new TreeMap<>(Map.of("open", "false")), OptionalInt.empty());
        var open = new ContentBlockStates.State("open", new TreeMap<>(Map.of("open", "true")), OptionalInt.empty());
        // The definition itself: at most 16 states, distinct ids, exactly one initial when there are any, transitions to its own.
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Definition(OptionalInt.empty(),
            IntStream.range(0, 17).mapToObj(index -> new ContentBlockStates.State("s" + index, new TreeMap<>(), OptionalInt.empty())).toList(),
            Optional.of("s0"), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Definition(OptionalInt.empty(), List.of(closed, closed),
            Optional.of("closed"), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Definition(OptionalInt.empty(), List.of(closed),
            Optional.empty(), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Definition(OptionalInt.empty(), List.of(),
            Optional.of("closed"), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Definition(OptionalInt.empty(), List.of(closed),
            Optional.of("open"), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Definition(OptionalInt.of(16), List.of(),
            Optional.empty(), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Definition(OptionalInt.empty(), List.of(closed),
            Optional.of("closed"), Map.of("use", new ContentBlockStates.Transition(Mode.SET, "open", Optional.empty()))));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.State("Open", new TreeMap<>(), OptionalInt.empty()));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Transition(Mode.TOGGLE, "open", Optional.of("open")));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockStates.Transition(Mode.SET, "open", Optional.of("closed")));

        // The profile around it: overrides only of a declared lit or open, no open under an allowed native use, no stated light
        // where the backing lights itself, transitions only on the profile's bindings and never two on one click.
        var powered = new ContentBlockStates.State("closed", new TreeMap<>(Map.of("powered", "false")), OptionalInt.empty());
        assertThrows(IllegalArgumentException.class, () -> withStates(hatch, new ContentBlockStates.Definition(OptionalInt.empty(),
            List.of(powered), Optional.of("closed"), Map.of())));
        assertThrows(IllegalArgumentException.class, () -> new ContentBlockProfile(hatch.id(), hatch.shape(), hatch.orientation(),
            hatch.backing(), hatch.state(), hatch.faces(), hatch.supportFilters(), hatch.breaking(), hatch.interactions(),
            ContentBlockProfile.NativeUse.ALLOW, new ContentBlockStates.Definition(OptionalInt.empty(), List.of(closed, open),
                Optional.of("closed"), Map.of()), hatch.revision()));
        ContentBlockProfile bulb = parse(BULB);
        assertThrows(IllegalArgumentException.class, () -> withStates(bulb, new ContentBlockStates.Definition(OptionalInt.of(4),
            List.of(), Optional.empty(), Map.of())));
        assertThrows(IllegalArgumentException.class, () -> withStates(hatch, new ContentBlockStates.Definition(OptionalInt.empty(),
            List.of(closed, open), Optional.of("closed"), Map.of("ring", new ContentBlockStates.Transition(Mode.SET, "open", Optional.empty())))));
        ContentBlockProfile twoRight = parse(bindings(TRAPDOOR, "{\"id\":\"a\",\"click\":\"right\",\"sneaking\":\"any\"},"
            + "{\"id\":\"b\",\"click\":\"any\",\"sneaking\":\"sneaking\"}"));
        assertThrows(IllegalArgumentException.class, () -> withStates(twoRight, new ContentBlockStates.Definition(OptionalInt.empty(),
            List.of(closed, open), Optional.of("closed"), Map.of("a", new ContentBlockStates.Transition(Mode.SET, "open", Optional.empty()),
                "b", new ContentBlockStates.Transition(Mode.SET, "closed", Optional.empty())))));
        assertDoesNotThrow(() -> withStates(twoRight, new ContentBlockStates.Definition(OptionalInt.empty(), List.of(closed, open),
            Optional.of("closed"), Map.of("a", new ContentBlockStates.Transition(Mode.SET, "open", Optional.empty())))));
    }

    private static ContentBlockProfile withStates(ContentBlockProfile profile, ContentBlockStates.Definition states) {
        return new ContentBlockProfile(profile.id(), profile.shape(), profile.orientation(), profile.backing(), profile.state(),
            profile.faces(), profile.supportFilters(), profile.breaking(), profile.interactions(), profile.nativeUse(), states,
            profile.revision());
    }
}
