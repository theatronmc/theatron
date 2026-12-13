package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureIds;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CompiledGestureTest {
    @Test void evaluatesRepositoryTalkWithCompiledLoopAndReusableBuffers() throws Exception {
        CompiledGesture gesture = CompiledGesture.decode(rig(), clips()).get(GestureIds.TALK);
        var evaluator = gesture.evaluator();
        double[] pose = evaluator.sample(400, CompiledGesture.Mode.LOOP, 1, 0, 0);
        assertEquals(110, pose.length);
        assertEquals(1.0, pose[11], 1e-8);
        assertEquals(Math.sin(Math.toRadians(0.75)), pose[13], 1e-6);
        double[] expected = pose.clone();
        assertSame(pose, evaluator.sample(4000, CompiledGesture.Mode.LOOP, 1, 0, 0));
        assertArrayEquals(expected, pose, 1e-8);
        evaluator.sample(198_400, CompiledGesture.Mode.LOOP, 1, 0, 0);
        assertArrayEquals(expected, pose, 1e-8);
        evaluator.sample(1000, CompiledGesture.Mode.LOOP, 0, 0, 0);
        assertEquals(0, pose[13]);
        assertEquals(1, pose[16]);
        assertEquals(200, gesture.blendInMs());
        assertEquals(200, gesture.blendOutMs());
    }

    @Test void decodesTheBundledClipSetKeyedByIdWithEachClipsOwnTiming() throws Exception {
        var set = CompiledGesture.decode(rig(), clips());
        assertEquals(List.of("theatron:backflip", "theatron:celebrate", "theatron:clap", "theatron:dab",
                "theatron:death", "theatron:floss", "theatron:moonwalk", "theatron:no", "theatron:point",
                "theatron:shrug", "theatron:six_seven", "theatron:take_l", GestureIds.TALK, "theatron:wave", "theatron:yes"),
            List.copyOf(set.keySet()));
        set.forEach((id, clip) -> assertEquals(id, clip.id()));
        assertEquals(2400, set.get("theatron:backflip").durationMs());
        assertEquals(2550, set.get("theatron:floss").durationMs());
        assertEquals(3417, set.get("theatron:take_l").durationMs());
        assertEquals(1500, set.get("theatron:no").durationMs());
        assertEquals(2000, set.get("theatron:yes").durationMs());
        assertEquals(750, set.get("theatron:take_l").loopStartMs());
        assertEquals(400, set.get(GestureIds.TALK).loopStartMs());
        assertEquals(4000, set.get(GestureIds.TALK).loopEndMs());
        double[] floss = set.get("theatron:floss").evaluator().sample(1000, CompiledGesture.Mode.ONCE, 1, 0, 0).clone();
        double[] talk = set.get(GestureIds.TALK).evaluator().sample(1000, CompiledGesture.Mode.ONCE, 1, 0, 0);
        assertFalse(java.util.Arrays.equals(floss, talk), "each clip samples its own segments");
    }

    @Test void refusesAClipSetWithoutTalkWithDuplicateOrInvalidIdsOrOverSixteenClips() throws Exception {
        assertThrows(IllegalArgumentException.class, () -> CompiledGesture.decode(rig(), with(clips(), set -> {
            for (int i = set.size() - 1; i >= 0; i--)
                if (GestureIds.TALK.equals(set.get(i).getAsJsonObject().get("id").getAsString())) set.remove(i);
        })));
        assertThrows(IllegalArgumentException.class, () -> CompiledGesture.decode(rig(), with(clips(), set -> set.add(set.get(0).deepCopy()))));
        assertThrows(IllegalArgumentException.class, () -> CompiledGesture.decode(rig(), with(clips(), set -> set.get(0).getAsJsonObject().addProperty("id", "Floss!"))));
        assertThrows(IllegalArgumentException.class, () -> CompiledGesture.decode(rig(), with(clips(), set -> { while (!set.isEmpty()) set.remove(0); })));
        assertEquals(16, CompiledGesture.decode(rig(), talkCopies(15)).size());
        assertThrows(IllegalArgumentException.class, () -> CompiledGesture.decode(rig(), talkCopies(16)));
    }

    @Test void rejectsNonFiniteAndMalformedCompiledArrays() throws Exception {
        var rig = rig();
        rig.getAsJsonArray("bones").get(1).getAsJsonObject().addProperty("parentIndex", 7);
        assertThrows(IllegalArgumentException.class, () -> CompiledGesture.decode(rig, clips()));
    }

    /** Talk plus {@code copies} renamed copies of it. */
    private static JsonObject talkCopies(int copies) throws Exception {
        return with(clips(), set -> {
            JsonObject talk = null;
            for (var clip : set) if (GestureIds.TALK.equals(clip.getAsJsonObject().get("id").getAsString())) talk = clip.getAsJsonObject();
            while (!set.isEmpty()) set.remove(0);
            set.add(talk);
            for (int i = 0; i < copies; i++) {
                JsonObject copy = talk.deepCopy();
                copy.addProperty("id", "theatron:copy_" + i);
                set.add(copy);
            }
        });
    }

    private static JsonObject with(JsonObject clips, java.util.function.Consumer<JsonArray> edit) {
        edit.accept(clips.getAsJsonArray("clips"));
        return clips;
    }

    static JsonObject rig() throws Exception { return fixture("rig.json"); }
    static JsonObject clips() throws Exception { return fixture("clips.json"); }
    private static JsonObject fixture(String name) throws Exception {
        return JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.gesture.fixtureRoot"), name))).getAsJsonObject();
    }
}
