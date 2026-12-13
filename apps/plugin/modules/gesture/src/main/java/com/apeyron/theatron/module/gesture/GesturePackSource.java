package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;

@FunctionalInterface
interface GesturePackSource {
    byte[] read(RuntimeResourcePackManifest manifest) throws Exception;
    default Retention retain(RuntimeResourcePackManifest manifest, byte[] bytes) throws Exception { return Retention.NONE; }
    interface Retention extends AutoCloseable {
        Retention NONE = new Retention() { public void keep() {} public void close() {} };
        void keep();
        void close() throws Exception;
    }

    static GesturePackSource https() {
        return manifest -> BoundedHttps.read(manifest.uri(), manifest.sizeBytes(), manifest.sizeBytes());
    }
}
