package com.apeyron.theatron.api.story;

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import java.nio.file.Files;
import java.nio.file.Path;
import static org.junit.jupiter.api.Assertions.*;

class StoryValueDomainTest {
    @Test void decimalDomainMatchesPortableAuthoringVectorsWithoutRounding() throws Exception {
        var cases = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.storyValueVectors")))).getAsJsonArray();
        for (var raw : cases) {
            var row = raw.getAsJsonObject(); String value = row.get("value").getAsString();
            if (row.get("valid").getAsBoolean()) assertEquals(value, new StoryValues.DecimalValue(value).value());
            else assertThrows(IllegalArgumentException.class, () -> new StoryValues.DecimalValue(value), value);
        }
        assertThrows(IllegalArgumentException.class, () -> new StoryValues.DecimalValue("1".repeat(4096)));
    }
    @Test void integersRemainExactAcrossTheSharedRuntimeBoundary() {
        for (long value : new long[]{-9_007_199_254_740_991L, 0, 9_007_199_254_740_991L})
            assertEquals(value, new StoryValues.IntegerValue(value).value());
        for (long value : new long[]{Long.MIN_VALUE, -9_007_199_254_740_992L, 9_007_199_254_740_992L, Long.MAX_VALUE})
            assertThrows(IllegalArgumentException.class, () -> new StoryValues.IntegerValue(value));
    }
}
