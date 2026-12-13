package com.apeyron.theatron.plugin.runtime;

import java.util.Map;

public interface InstallationProofSigner {
    Map<String, String> proofHeaders(String method, String path, byte[] body);
}
