package com.apeyron.theatron.extensions.example;

import com.apeyron.theatron.extensions.standard.ExtensionStandard;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class JavaHostInteropTest {
    @Test void javaHostCallsKotlinBlueprintWhichCallsExistingJavaCapabilityApi() {
        var blueprint = new WelcomeBlueprint();
        assertEquals("theatron:flow-invocation", blueprint.javaHostCapabilityId());
        var manifest = blueprint.describe("paper-1.21.4");
        assertTrue(ExtensionStandard.validateManifest(manifest).isEmpty());
        assertEquals(6, manifest.getAsJsonArray("entries").size());
    }
}
