package com.apeyron.theatron.api.story;

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** ADR-0137: compiled Story text renders each viewer's own value from memory. */
class StoryTextTest {
    private static final UUID ADA = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID BOB = UUID.fromString("00000000-0000-0000-0000-00000000000b");

    /** Player values per viewer; `story:pot` is a server Variable, the same for everyone. */
    private static final StoryValues STORY = new StoryValues() {
        @Override public Optional<ValueSnapshot> valueFor(UUID playerId, String key) {
            return Optional.ofNullable(switch (key) {
                case "story:coins" -> new IntegerValue(ADA.equals(playerId) ? 7 : 3);
                case "story:pot" -> new IntegerValue(120);
                case "story:rate" -> new DecimalValue("12.5");
                case "story:rank" -> new EnumValue("gold");
                case "story:open" -> new BooleanValue(true);
                default -> null;
            }).map(value -> new ValueSnapshot(value, 1));
        }
        @Override public Value externalValue(UUID playerId, String key) {
            if (key.equals("story:online")) return new IntegerValue(42);
            throw new IllegalStateException("unresolved");
        }
    };

    @Test void rendersEachViewersPlayerValueAndTheSharedServerValue() {
        StoryText text = StoryText.fromJson(JsonParser.parseString("""
            [{"kind":"literal","text":"Hai "},{"kind":"variable","key":"story:coins"},{"kind":"literal","text":" monete, piatto "},
             {"kind":"variable","key":"story:pot"},{"kind":"literal","text":" · "},{"kind":"context","name":"player"}]"""), Set.of("player"));
        Map<UUID, String> names = Map.of(ADA, "Ada", BOB, "Bob");
        assertEquals("Hai 7 monete, piatto 120 · Ada", text.render(STORY, ADA, name -> names.get(ADA)));
        assertEquals("Hai 3 monete, piatto 120 · Bob", text.render(STORY, BOB, name -> names.get(BOB)));
        assertEquals(Set.of("story:coins", "story:pot"), text.variableKeys());
        assertTrue(text.readsStory());
    }

    @Test void formatsLikeFlowTextAndNeverPrintsBracesOrBooleans() {
        StoryText text = new StoryText(java.util.List.of(
            new StoryText.VariableRef("story:rate"), new StoryText.Literal("|"), new StoryText.VariableRef("story:rank"),
            new StoryText.Literal("|"), new StoryText.VariableRef("story:ghost"), new StoryText.Literal("|"),
            new StoryText.VariableRef("story:open"), new StoryText.Literal("|"), new StoryText.ExternalRef("story:online"),
            new StoryText.Literal("|"), new StoryText.ExternalRef("story:down"), new StoryText.Literal("|"), new StoryText.ContextRef("value")));
        assertEquals("12.5|gold|||42|0|", text.render(STORY, ADA, name -> null));
        assertEquals(Set.of("story:online", "story:down"), text.externalKeys());
    }

    @Test void refusesMalformedOrUnexpectedSegments() {
        assertThrows(IllegalArgumentException.class, () -> StoryText.fromJson(JsonParser.parseString("[{\"kind\":\"context\",\"name\":\"npc\"}]"), Set.of("player")));
        assertThrows(IllegalArgumentException.class, () -> StoryText.fromJson(JsonParser.parseString("[{\"kind\":\"variable\",\"key\":\"Bad Key\"}]"), Set.of()));
        assertThrows(IllegalArgumentException.class, () -> StoryText.fromJson(JsonParser.parseString("[{\"kind\":\"literal\",\"text\":\"x\",\"extra\":1}]"), Set.of()));
        assertThrows(IllegalArgumentException.class, () -> StoryText.fromJson(JsonParser.parseString("{}"), Set.of()));
    }

    @Test void activationTokenizerKeepsUnknownTokensLiteral() {
        StoryText text = StoryText.parse("Uccidi {value}/{target} {boss}", Set.of("value", "target"));
        assertEquals(java.util.List.of(new StoryText.Literal("Uccidi "), new StoryText.ContextRef("value"), new StoryText.Literal("/"),
            new StoryText.ContextRef("target"), new StoryText.Literal(" {boss}")), text.segments());
        assertFalse(text.readsStory());
        assertEquals("Uccidi 1/3 {boss}", text.render(STORY, ADA, name -> name.equals("value") ? "1" : "3"));
    }
}
