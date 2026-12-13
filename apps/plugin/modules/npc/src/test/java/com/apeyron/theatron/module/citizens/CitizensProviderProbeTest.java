package com.apeyron.theatron.module.citizens;

import net.citizensnpcs.api.ai.Navigator;
import net.citizensnpcs.api.ai.NavigatorParameters;
import net.citizensnpcs.api.npc.MetadataStore;
import net.citizensnpcs.api.npc.NPC;
import net.citizensnpcs.api.npc.NPCRegistry;
import net.citizensnpcs.api.trait.trait.Equipment;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

final class CitizensProviderProbeTest {
    @Test
    void probeExercisesDisposableNpcSurfacesAndAlwaysRemovesTheNpc() {
        Fixture fixture = healthyFixture();

        var result = CitizensProviderProbe.probe(fixture.provider(), fixture.facade());

        assertTrue(result.usable());
        verify(fixture.registry()).createNPC(org.bukkit.entity.EntityType.PLAYER, "Theatron compatibility probe");
        verify(fixture.metadata()).set(anyString(), any());
        verify(fixture.metadata()).remove(anyString());
        verify(fixture.npc()).getNavigator();
        verify(fixture.npc()).getOrAddTrait(Equipment.class);
        verify(fixture.registry()).deregister(fixture.npc());
        verify(fixture.npc(), never()).spawn(any(org.bukkit.Location.class));
        verify(fixture.registry(), never()).saveToStore();
    }

    @Test
    void probeFailsWhenARequiredNpcInterfaceIsUnavailableAndStillCleansUp() {
        Fixture fixture = healthyFixture();
        when(fixture.npc().getNavigator()).thenReturn(null);

        var result = CitizensProviderProbe.probe(fixture.provider(), fixture.facade());

        assertFalse(result.usable());
        assertTrue(result.reason().contains("navigator"));
        verify(fixture.registry()).deregister(fixture.npc());
    }

    @Test
    void linkageFailureIsContainedAsAnIncompatibleProbeResult() {
        Fixture fixture = healthyFixture();
        when(fixture.registry().createNPC(any(), anyString()))
            .thenThrow(new NoSuchMethodError("changed upstream API"));

        var result = CitizensProviderProbe.probe(fixture.provider(), fixture.facade());

        assertFalse(result.usable());
        assertTrue(result.reason().contains("NoSuchMethodError"));
        assertTrue(result.reason().length() <= 500);
    }

    @Test
    void absentCitizensImplementationFailsWithoutTouchingARegistry() {
        CitizensProviderProbe.Facade facade = mock(CitizensProviderProbe.Facade.class);

        var result = CitizensProviderProbe.probe(null, facade);

        assertFalse(result.usable());
        assertTrue(result.reason().contains("implementation"));
        verify(facade, never()).temporaryRegistry();
    }

    @Test
    void nameOnlyCandidateCannotStandInForTheActiveCitizensImplementation() {
        Fixture fixture = healthyFixture();
        org.bukkit.plugin.Plugin differentCandidate = mock(org.bukkit.plugin.Plugin.class);

        var result = CitizensProviderProbe.probe(differentCandidate, fixture.facade());

        assertFalse(result.usable());
        assertTrue(result.reason().contains("active API implementation"));
        verify(fixture.facade(), never()).temporaryRegistry();
    }

    private static Fixture healthyFixture() {
        CitizensProviderProbe.Facade facade = mock(CitizensProviderProbe.Facade.class);
        org.bukkit.plugin.Plugin provider = mock(org.bukkit.plugin.Plugin.class);
        NPCRegistry registry = mock(NPCRegistry.class);
        NPC npc = mock(NPC.class);
        MetadataStore metadata = mock(MetadataStore.class);
        Navigator navigator = mock(Navigator.class);
        NavigatorParameters parameters = mock(NavigatorParameters.class);
        Equipment equipment = mock(Equipment.class);

        when(facade.hasImplementation()).thenReturn(true);
        when(facade.implementationPlugin()).thenReturn(provider);
        when(facade.temporaryRegistry()).thenReturn(registry);
        when(registry.createNPC(any(), anyString())).thenReturn(npc);
        when(npc.getOwningRegistry()).thenReturn(registry);
        when(npc.data()).thenReturn(metadata);
        when(metadata.get(anyString())).thenReturn("theatron-probe");
        when(npc.getNavigator()).thenReturn(navigator);
        when(navigator.getDefaultParameters()).thenReturn(parameters);
        when(navigator.getLocalParameters()).thenReturn(parameters);
        when(npc.getOrAddTrait(Equipment.class)).thenReturn(equipment);
        return new Fixture(provider, facade, registry, npc, metadata);
    }

    private record Fixture(
        org.bukkit.plugin.Plugin provider,
        CitizensProviderProbe.Facade facade,
        NPCRegistry registry,
        NPC npc,
        MetadataStore metadata
    ) {}
}
