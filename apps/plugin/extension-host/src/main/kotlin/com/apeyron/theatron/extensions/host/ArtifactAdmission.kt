package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest

/** Admission of one complete selected installation. Does not discover or trust loose JARs. */
object ArtifactAdmission {
    const val MAX_INSTALLATION_BYTES = 128 * 1024 * 1024

    @JvmStatic fun prepare(requests: List<ArtifactRequest>, platform: HostPlatform, contracts: Set<ContractVersion>): List<VerifiedArtifact> {
        admission(requests.size <= ActivationPlan.MAX_EXTENSIONS, "plan.limit") { "Too many installed extensions" }
        var expanded = 0L
        val verified = requests.map { request ->
            ArtifactVerifier.verify(request, platform).also {
                expanded += it.expandedSizeBytes
                admission(expanded <= MAX_INSTALLATION_BYTES, "plan.byte-limit") { "Installation exceeds expanded byte budget" }
            }
        }
        return ActivationPlan.resolve(verified, contracts)
    }
}
