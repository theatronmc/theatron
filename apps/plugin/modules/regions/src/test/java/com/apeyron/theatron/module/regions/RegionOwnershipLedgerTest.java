package com.apeyron.theatron.module.regions;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class RegionOwnershipLedgerTest {
    @TempDir Path directory;
    @Test void roundTripsQualifiedKeysWorldsAndRevisionsAndReplacesRemovedOwnership() throws Exception {
        var file = directory.resolve("nested/managed-regions.properties").toFile();
        var entries = Map.of("direct:placement/region:square", new RegionOwnershipLedger.Entry("theatron__square", "world", "revision-1"));
        RegionOwnershipLedger.write(file, entries);
        assertEquals(entries, RegionOwnershipLedger.read(file));
        assertThrows(UnsupportedOperationException.class, () -> RegionOwnershipLedger.read(file).clear());
        var provider = new WorldGuardRegionProvider(file);
        assertEquals("direct:placement/region:square", provider.authoredKey("theatron__square", "world"));
        assertNull(provider.authoredKey("theatron__square", "other-world"));
        RegionOwnershipLedger.write(file, Map.of());
        assertTrue(RegionOwnershipLedger.read(file).isEmpty());
        assertFalse(Files.exists(Path.of(file + ".tmp")));
    }
    @Test void refusesObsoleteIncompleteAmbiguousAndMalformedOwnershipBeforeProviderConstruction() throws Exception {
        var file = directory.resolve("managed-regions.properties");
        for (var contents : new String[]{
            "old=theatron__old\n",
            "old=theatron__old\\trevision-1\n",
            "old=theatron__old\\t\\trevision-1\n",
            "old=theatron__old\\tworld\\t\n",
            "old=theatron__old\\tworld\\trevision-1\\textra\n",
            "a=theatron__same\\tworld\\tr1\nb=theatron__same\\tworld\\tr2\n",
            "a=theatron__a\\tworld\\tr1\na=theatron__b\\tworld\\tr2\n",
            "a=bad id\\tworld\\tr1\n",
            "a=\\uZZZZ\n"
        }) {
            Files.writeString(file, contents);
            assertThrows(IllegalStateException.class, () -> new WorldGuardRegionProvider(file.toFile()), contents);
            assertEquals(contents, Files.readString(file));
        }
    }
    @Test void invalidWritePreservesThePreviouslyDurableLedger() throws Exception {
        var file = directory.resolve("managed-regions.properties");
        var original = Map.of("a", new RegionOwnershipLedger.Entry("theatron__a", "world", "r1"));
        RegionOwnershipLedger.write(file.toFile(), original);
        byte[] before = Files.readAllBytes(file);
        var ambiguous = Map.of("a", original.get("a"), "b", original.get("a"));
        assertThrows(IllegalArgumentException.class, () -> RegionOwnershipLedger.write(file.toFile(), ambiguous));
        assertArrayEquals(before, Files.readAllBytes(file));
        assertEquals(original, RegionOwnershipLedger.read(file.toFile()));
    }
    @Test void nonexistentLedgerIsEmptyButUnreadablePathIsAnError() {
        assertTrue(RegionOwnershipLedger.read(directory.resolve("missing").toFile()).isEmpty());
        assertThrows(IllegalStateException.class, () -> RegionOwnershipLedger.read(directory.toFile()));
    }
}
