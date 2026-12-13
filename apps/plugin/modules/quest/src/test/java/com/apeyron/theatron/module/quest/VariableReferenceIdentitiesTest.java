package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.runtime.*;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class VariableReferenceIdentitiesTest {
    @Test void allVariableKindsAgreeWithIndependentCloudFreezeVectorsWithoutReadingCurrentState() throws Exception {
        var runtime = mock(StoryStateRuntime.class);
        var materializer = new QuestVariableMaterializer(runtime);
        assertEquals(Set.of("theatron:variable", "theatron:variable.boolean", "theatron:variable.integer", "theatron:variable.decimal", "theatron:variable.enum"), materializer.referenceKinds());
        var vectors = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"), "variable-reference-identities-v1.json"))).getAsJsonArray();
        for (var value : vectors) {
            var vector = value.getAsJsonObject(); JsonObject row = vector.getAsJsonObject("resource");
            var resource = new RuntimeResourceView(row.get("key").getAsString(), row.get("kind").getAsString(), 1, row.getAsJsonObject("body"), List.of(), List.of());
            var reference = new RuntimeResourceReference("theatron:variable", vector.getAsJsonObject("source").get("key").getAsString());
            assertEquals(vector.get("canonical").getAsString(), CanonicalJson.serialize(vector.get("source")));
            var identities = materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(resource), Set.of(reference));
            assertEquals(Map.of(reference, vector.get("sha256").getAsString()), identities);
            assertEquals(Map.of(), materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(resource), Set.of(new RuntimeResourceReference("theatron:variable", "story:missing"))));
            var typed = new RuntimeResourceReference("theatron:variable." + row.getAsJsonObject("body").get("type").getAsString(), reference.key());
            assertEquals(Map.of(reference, vector.get("sha256").getAsString(), typed, vector.get("sha256").getAsString()),
                materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(resource), Set.of(reference, typed)));
            for (String kind : materializer.referenceKinds()) {
                if (kind.equals(reference.kind()) || kind.equals(typed.kind())) continue;
                assertEquals(Map.of(), materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(resource),
                    Set.of(new RuntimeResourceReference(kind, reference.key()))));
            }
            JsonObject changed = resource.body(); changed.addProperty("storyNamespace", "00000000-0000-4000-8000-000000000222");
            var other = new RuntimeResourceView(resource.key(), resource.kind(), 1, changed, List.of(), List.of());
            assertNotEquals(identities, materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(other), Set.of(reference)));
            assertThrows(InvalidRuntimeResourceException.class, () -> materializer.resolveReferences(RuntimeMaterializationContext.local(), List.of(resource, resource), Set.of(reference)));
        }
        verifyNoInteractions(runtime);
    }
}
