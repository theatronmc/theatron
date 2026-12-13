package com.apeyron.theatron.module.content;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.inventory.meta.components.CustomModelDataComponent;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Storage-open models (ADR-0142): the display item's custom model data, against Bukkit's component API (mocked). */
final class FurnitureDisplayModelTest {

    /** The one pin the pack compiler, shared-types and the plugin all read. */
    @Test
    void theReservedStringIsTheSharedContractFixtures() throws Exception {
        JsonObject contract = JsonParser.parseString(Files.readString(
            Path.of("../../../../packages/shared-types/fixtures/item-presentation-variants/contract.json"))).getAsJsonObject();
        assertEquals(contract.getAsJsonObject("storageOpen").get("string").getAsString(), FurnitureDisplayModel.STORAGE_OPEN_STRING);
    }

    @Test
    void openWritesTheReservedStringAsTheOnlyStringOnACopyAndClosedClearsIt() {
        ItemStack shown = mock(ItemStack.class);
        ItemStack copy = mock(ItemStack.class);
        ItemMeta meta = mock(ItemMeta.class);
        CustomModelDataComponent model = mock(CustomModelDataComponent.class);
        when(shown.getItemMeta()).thenReturn(meta);
        when(shown.clone()).thenReturn(copy);
        when(meta.getCustomModelDataComponent()).thenReturn(model);
        when(model.getStrings()).thenReturn(List.of());

        assertSame(shown, FurnitureDisplayModel.withStorageOpen(shown, false), "already closed: the same stack, nothing written");
        verify(shown, never()).setItemMeta(any());
        assertSame(copy, FurnitureDisplayModel.withStorageOpen(shown, true));
        verify(model).setStrings(List.of(FurnitureDisplayModel.STORAGE_OPEN_STRING));
        verify(meta).setCustomModelDataComponent(model);
        verify(copy).setItemMeta(meta);
        verify(shown, never()).setItemMeta(any());

        when(model.getStrings()).thenReturn(List.of(FurnitureDisplayModel.STORAGE_OPEN_STRING));
        assertSame(shown, FurnitureDisplayModel.withStorageOpen(shown, true));
        assertSame(copy, FurnitureDisplayModel.withStorageOpen(shown, false));
        verify(model).setStrings(List.of());
    }
}
