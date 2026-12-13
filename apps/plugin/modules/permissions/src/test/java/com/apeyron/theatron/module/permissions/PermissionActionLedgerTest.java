package com.apeyron.theatron.module.permissions;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.File;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

final class PermissionActionLedgerTest {
    @TempDir Path directory;

    @Test
    void claimsAnIntentOnlyOnceWhileItIsInFlightAndReplaysItsDurableResult() throws Exception {
        File file = directory.resolve("actions.json").toFile();
        PermissionActionLedger ledger = new PermissionActionLedger(file);

        assertTrue(ledger.claim("intent-1").acquired());
        assertFalse(ledger.claim("intent-1").acquired());

        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        ledger.put("intent-1", result);

        PermissionActionLedger.Claim completed = ledger.claim("intent-1");
        assertFalse(completed.acquired());
        assertTrue(completed.completed().get("ok").getAsBoolean());
        assertTrue(new PermissionActionLedger(file).claim("intent-1").completed().get("ok").getAsBoolean());
    }
}
