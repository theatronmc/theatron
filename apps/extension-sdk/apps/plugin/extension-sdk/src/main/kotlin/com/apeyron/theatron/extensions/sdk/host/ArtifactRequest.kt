package com.apeyron.theatron.extensions.sdk.host

import com.google.gson.JsonObject
import java.nio.file.Path

/** Module/kernel installation input. Admission authority supplies release metadata, not a JAR sidecar. */
data class ArtifactRequest(val path: Path, val admittedRelease: JsonObject)
