package com.apeyron.theatron.api.audience;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import java.util.UUID;

/** Initial managed display surface. Audience composition expands in Sprint 116. */
public interface AudienceExtensionContract {
    String VERSION = "1.0.0";
    Capability<AudienceExtensionContract> CAPABILITY = new Capability<>("theatron:audience", AudienceExtensionContract.class);
    Registration display(UUID playerId, String message);
}
