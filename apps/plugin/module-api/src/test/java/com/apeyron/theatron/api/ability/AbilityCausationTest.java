package com.apeyron.theatron.api.ability;

import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.InvocationCause;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class AbilityCausationTest {
    private static final RuntimeResourceReference SWORD = new RuntimeResourceReference("theatron:item", "theatron:sword");
    private static final RuntimeResourceReference AXE = new RuntimeResourceReference("theatron:item", "theatron:axe");
    private static final String DAMAGE = "theatron:world.damage-entity";

    @Test void oneChainCountsGeneratedLevelsUpToFourAndNoFurther() {
        var root = AbilityCausation.root(SWORD, Optional.of("use"));
        assertEquals(0, root.depth()); assertFalse(root.generated());
        assertEquals(Optional.of(SWORD), root.item()); assertEquals(Optional.of("use"), root.binding());
        var level = root;
        for (int depth = 1; depth <= AbilityCausation.MAX_DEPTH; depth++) {
            var generated = level.generate(DAMAGE).orElseThrow();
            assertEquals(depth, generated.depth()); assertTrue(generated.generated());
            assertEquals(root.chainId(), generated.chainId()); assertEquals(Optional.of(DAMAGE), generated.ability());
            // The generating Item and binding are the ones whose work ran the ability.
            assertEquals(level.item(), generated.item()); assertEquals(level.binding(), generated.binding());
            // The next piece of work stays in the chain and depth, under its own Item and binding.
            level = generated.admitting(AXE, Optional.of("second"));
            assertEquals(depth, level.depth()); assertFalse(level.generated());
            assertEquals(Optional.of(AXE), level.item()); assertEquals(Optional.of("second"), level.binding());
        }
        assertTrue(level.generate(DAMAGE).isEmpty(), "a fifth level is never produced");
        assertNotEquals(root.chainId(), AbilityCausation.root(SWORD, Optional.empty()).chainId());
    }

    @Test void refusesFramesOutsideTheBoundsAndMalformedNames() {
        var chain = UUID.randomUUID();
        for (int depth : new int[] {-1, AbilityCausation.MAX_DEPTH + 1}) assertThrows(IllegalArgumentException.class,
            () -> new AbilityCausation(chain, depth, Optional.of(DAMAGE), Optional.empty(), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new AbilityCausation(chain, 0, Optional.of(DAMAGE), Optional.empty(), Optional.empty()));
        for (String ability : new String[] {"damage", "Theatron:damage", "theatron:", "a:" + "b".repeat(81)})
            assertThrows(IllegalArgumentException.class, () -> new AbilityCausation(chain, 1, Optional.of(ability), Optional.empty(), Optional.empty()));
        for (String binding : new String[] {" ", "b".repeat(129)})
            assertThrows(IllegalArgumentException.class, () -> new AbilityCausation(chain, 1, Optional.empty(), Optional.empty(), Optional.of(binding)));
        assertThrows(NullPointerException.class, () -> new AbilityCausation(null, 0, Optional.empty(), Optional.empty(), Optional.empty()));
        assertThrows(NullPointerException.class, () -> new AbilityCausation(chain, 0, null, Optional.empty(), Optional.empty()));
        // Work admitted by a generated observation keeps its depth without claiming to be generated.
        assertFalse(new AbilityCausation(chain, 3, Optional.empty(), Optional.of(SWORD), Optional.empty()).generated());
    }

    @Test void generatorsFollowTheChainThroughAdmissionAndNameEveryGeneratingAbility() {
        String mining = "theatron:farming.area-mining";
        var root = AbilityCausation.root(SWORD, Optional.of("mine"));
        assertEquals(java.util.List.of(), root.generators());
        var mined = root.generate(mining).orElseThrow();
        assertEquals(java.util.List.of(mining), mined.generators());
        assertTrue(mined.descendsFrom(mining)); assertFalse(mined.descendsFrom(DAMAGE));
        // Admission forgets the generating ability but not the lineage: work down the chain still knows.
        var admitted = mined.admitting(AXE, Optional.of("second"));
        assertFalse(admitted.generated()); assertTrue(admitted.descendsFrom(mining));
        var struck = admitted.generate(DAMAGE).orElseThrow();
        assertEquals(java.util.List.of(mining, DAMAGE), struck.generators());
        assertTrue(struck.admitting(SWORD, Optional.empty()).descendsFrom(mining));
        assertFalse(AbilityCausation.root(SWORD, Optional.of("mine")).descendsFrom(mining), "another chain knows nothing of this one");
        // The five-component form knows only its own generating ability.
        var chain = UUID.randomUUID();
        assertEquals(java.util.List.of(DAMAGE), new AbilityCausation(chain, 1, Optional.of(DAMAGE), Optional.empty(), Optional.empty()).generators());
        assertEquals(java.util.List.of(), new AbilityCausation(chain, 2, Optional.empty(), Optional.empty(), Optional.empty()).generators());
        assertThrows(IllegalArgumentException.class, () -> new AbilityCausation(chain, 1, Optional.empty(), Optional.empty(),
            Optional.empty(), java.util.List.of(mining, DAMAGE)), "at most one generator per level");
        assertThrows(IllegalArgumentException.class, () -> new AbilityCausation(chain, 2, Optional.of(DAMAGE), Optional.empty(),
            Optional.empty(), java.util.List.of(DAMAGE, mining)), "the ability is the newest generator");
        assertThrows(IllegalArgumentException.class, () -> new AbilityCausation(chain, 1, Optional.of(DAMAGE), Optional.empty(),
            Optional.empty(), java.util.List.of()));
        assertThrows(IllegalArgumentException.class, () -> new AbilityCausation(chain, 1, Optional.empty(), Optional.empty(),
            Optional.empty(), java.util.List.of("mining")));
        assertThrows(NullPointerException.class, () -> new AbilityCausation(chain, 0, Optional.empty(), Optional.empty(), Optional.empty(), null));
        var lineage = new java.util.ArrayList<>(java.util.List.of(mining));
        var frame = new AbilityCausation(chain, 1, Optional.of(mining), Optional.empty(), Optional.empty(), lineage);
        lineage.add(DAMAGE);
        assertEquals(java.util.List.of(mining), frame.generators(), "the lineage is copied");
    }

    @Test void theCurrentFrameIsCallContextRestoredOnEveryExit() {
        assertTrue(AbilityCausation.current().isEmpty());
        var root = AbilityCausation.root(SWORD, Optional.of("use"));
        var generated = root.generate(DAMAGE).orElseThrow();
        AbilityCausation.within(root, () -> {
            assertEquals(Optional.of(root), AbilityCausation.current());
            AbilityCausation.within(generated, () -> { assertEquals(Optional.of(generated), AbilityCausation.current()); return null; });
            assertEquals(Optional.of(root), AbilityCausation.current());
            assertThrows(IllegalStateException.class, () -> AbilityCausation.within(generated, () -> { throw new IllegalStateException("fails"); }));
            assertEquals(Optional.of(root), AbilityCausation.current());
            return null;
        });
        assertTrue(AbilityCausation.current().isEmpty());
        // The host slot is shared with other owners; anything that is not a frame is no causation.
        InvocationCause.within("another module's cause", () -> { assertTrue(AbilityCausation.current().isEmpty()); return null; });
        assertThrows(NullPointerException.class, () -> AbilityCausation.within(null, () -> null));
        assertNull(InvocationCause.replace(root));
        assertSame(root, InvocationCause.replace(null));
        assertNull(InvocationCause.current());
    }
}
