package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.conversation.ConversationProvider;
import com.apeyron.theatron.api.flow.FlowTriggerRuntime;
import net.citizensnpcs.api.event.DespawnReason;
import net.citizensnpcs.api.event.NPCDespawnEvent;
import net.citizensnpcs.api.event.NPCRightClickEvent;
import net.citizensnpcs.api.npc.NPC;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.HashSet;
import java.util.function.Supplier;

import static org.mockito.Mockito.*;

/** npc reports the interaction to the conversation core and never drives its presentation (ADR-0151). */
class CitizensConversationInteractionTest {
    @Test void aRightClickDuringASessionGoesToTheConversationAndStartsNoFlow() throws Exception {
        var conversations = mock(ConversationProvider.class);
        var triggers = mock(FlowTriggerRuntime.class);
        var provider = provider(conversations, triggers);
        var npc = npc("actor:ada");
        var player = mock(Player.class);
        when(conversations.interact(player, "actor:ada")).thenReturn(true);

        provider.onRightClick(new NPCRightClickEvent(npc, player));

        verify(conversations).interact(player, "actor:ada");
        verifyNoInteractions(triggers);
    }

    @Test void aRightClickTheConversationDoesNotTakeStartsTheFlow() throws Exception {
        var conversations = mock(ConversationProvider.class);
        var triggers = mock(FlowTriggerRuntime.class);
        var provider = provider(conversations, triggers);
        var npc = npc("actor:ada");
        when(npc.isSpawned()).thenReturn(true);
        var player = mock(Player.class);

        provider.onRightClick(new NPCRightClickEvent(npc, player));

        verify(conversations).interact(player, "actor:ada");
        verify(triggers).npcRightClick(eq("actor:ada"), any(), eq(player), any());
    }

    @Test void aDespawnEndsTheSessionsAnchoredToTheNpc() throws Exception {
        var conversations = mock(ConversationProvider.class);
        var provider = provider(conversations, mock(FlowTriggerRuntime.class));

        provider.onNpcDespawn(new NPCDespawnEvent(npc("actor:ada"), DespawnReason.PLUGIN));

        verify(conversations).clearByAnchor("actor:ada");
    }

    private static CitizensV2Provider provider(ConversationProvider conversations, FlowTriggerRuntime triggers) throws Exception {
        var provider = mock(CitizensV2Provider.class, CALLS_REAL_METHODS);
        set(provider, "conversations", conversations);
        set(provider, "flowTriggers", (Supplier<FlowTriggerRuntime>) () -> triggers);
        set(provider, "deploymentEpochs", new HashMap<String, Long>());
        set(provider, "deathRespawns", new HashSet<String>());
        return provider;
    }

    private static NPC npc(String key) {
        var npc = mock(NPC.class, RETURNS_DEEP_STUBS);
        when(npc.data().has("theatron.v2-placement")).thenReturn(true);
        when(npc.data().get("theatron.v2-placement")).thenReturn(key);
        when(npc.getName()).thenReturn("Ada");
        return npc;
    }

    private static void set(Object target, String field, Object value) throws Exception {
        var member = CitizensV2Provider.class.getDeclaredField(field); member.setAccessible(true); member.set(target, value);
    }
}
