package com.apeyron.theatron.api.runtime;

import com.apeyron.theatron.api.Registration;

public interface RuntimeMaterializerRegistry {
    Registration register(RuntimeMaterializer materializer);
}
