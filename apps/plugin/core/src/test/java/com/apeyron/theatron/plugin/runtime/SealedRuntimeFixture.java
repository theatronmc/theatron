package com.apeyron.theatron.plugin.runtime;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.MGF1ParameterSpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;

/** Seals runtime snapshots as the Engine does, so tests restore through the real envelope verifier. */
public final class SealedRuntimeFixture {
    private final KeyPair root = ec();
    private final KeyPair deployment = ec();
    private final KeyPair installation = rsa();
    private final String tenantId;
    private final String serverId;
    private final String installationId;
    private final String wrappingFingerprint;

    public SealedRuntimeFixture(String tenantId, String serverId, String installationId, String wrappingFingerprint) {
        this.tenantId = tenantId;
        this.serverId = serverId;
        this.installationId = installationId;
        this.wrappingFingerprint = wrappingFingerprint;
    }

    public String rootPublicKeyPem() { return pem("PUBLIC KEY", root.getPublic().getEncoded()); }

    public InstallationIdentity identity() {
        return new InstallationIdentity(installationId, tenantId, serverId, "proof", wrappingFingerprint, "token", "",
            pem("PRIVATE KEY", installation.getPrivate().getEncoded()));
    }

    /** The UTF-8 envelope for {@code plaintext}, signed by a deployment key the product root certified. */
    public byte[] seal(String acquiredDeploymentId, byte[] plaintext, String exactTarget) throws Exception {
        JsonObject metadata = new JsonObject();
        metadata.addProperty("formatVersion", 2);
        metadata.addProperty("type", "runtime-snapshot");
        metadata.addProperty("tenantId", tenantId);
        metadata.addProperty("serverId", serverId);
        metadata.addProperty("installationId", installationId);
        metadata.addProperty("acquiredDeploymentId", acquiredDeploymentId);
        metadata.addProperty("runtimeSnapshotContentHash", HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(plaintext)));
        metadata.addProperty("runtimeSnapshotSizeBytes", plaintext.length);
        metadata.addProperty("exactTarget", exactTarget);
        metadata.addProperty("presentationInputHash", "b".repeat(64));
        JsonObject pack = new JsonObject();
        pack.addProperty("type", "none");
        metadata.add("resourcePack", pack);

        KeyGenerator keys = KeyGenerator.getInstance("AES");
        keys.init(256);
        SecretKey contentKey = keys.generateKey();
        byte[] iv = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
        Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
        aes.init(Cipher.ENCRYPT_MODE, contentKey, new GCMParameterSpec(128, iv));
        aes.updateAAD(SealedDeploymentEnvelopeVerifier.canonicalJson(metadata).getBytes(StandardCharsets.UTF_8));
        byte[] sealed = aes.doFinal(plaintext);

        JsonObject encryption = new JsonObject();
        encryption.addProperty("alg", "AES-256-GCM");
        encryption.addProperty("iv", SealedDeploymentEnvelopeVerifier.base64UrlEncode(iv));
        encryption.addProperty("tagLengthBits", 128);
        encryption.addProperty("ciphertextSha256", HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(sealed)));
        Cipher rsa = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
        rsa.init(Cipher.WRAP_MODE, installation.getPublic(),
            new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT));
        JsonObject keyWrap = new JsonObject();
        keyWrap.addProperty("alg", "RSA-OAEP-256");
        keyWrap.addProperty("wrappingKeyFingerprint", wrappingFingerprint);
        keyWrap.addProperty("wrappedContentKey", SealedDeploymentEnvelopeVerifier.base64UrlEncode(rsa.wrap(contentKey)));

        JsonObject certificate = new JsonObject();
        certificate.addProperty("formatVersion", 1);
        certificate.addProperty("subjectKeyId", "deployment-key-1");
        certificate.addProperty("issuerKeyId", "product-root-1");
        certificate.addProperty("alg", "ECDSA-P256-SHA256");
        certificate.add("publicKeyJwk", jwk((ECPublicKey) deployment.getPublic()));
        certificate.addProperty("issuedAt", "2026-09-01T00:00:00Z");
        certificate.addProperty("rootSignature", sign(root.getPrivate(), SealedDeploymentEnvelopeVerifier.canonicalJson(certificate)));
        JsonObject signing = new JsonObject();
        signing.addProperty("alg", "ECDSA-P256-SHA256");
        signing.addProperty("signingKeyId", "deployment-key-1");
        signing.add("certificate", certificate);

        JsonObject envelope = new JsonObject();
        envelope.add("metadata", metadata);
        envelope.add("encryption", encryption);
        envelope.add("keyWrap", keyWrap);
        envelope.addProperty("ciphertext", SealedDeploymentEnvelopeVerifier.base64UrlEncode(sealed));
        envelope.add("signing", signing);
        envelope.addProperty("signature", sign(deployment.getPrivate(), SealedDeploymentEnvelopeVerifier.canonicalJson(envelope)));
        return envelope.toString().getBytes(StandardCharsets.UTF_8);
    }

    /** Opens an envelope exactly as the protected session does at restore. */
    public OpenedDeploymentEnvelope open(byte[] envelope) throws Exception {
        return new SealedDeploymentEnvelopeVerifier(tenantId, serverId, installationId, wrappingFingerprint, root.getPublic())
            .open(new String(envelope, StandardCharsets.UTF_8), installation.getPrivate());
    }

    /** The same envelope with one signature byte flipped: everything else stays valid. */
    public static byte[] withFlippedSignature(byte[] envelope) {
        JsonObject parsed = JsonParser.parseString(new String(envelope, StandardCharsets.UTF_8)).getAsJsonObject();
        byte[] signature = Base64.getUrlDecoder().decode(parsed.get("signature").getAsString());
        signature[signature.length / 2] ^= 0x01;
        parsed.addProperty("signature", SealedDeploymentEnvelopeVerifier.base64UrlEncode(signature));
        return parsed.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static String sign(PrivateKey key, String payload) throws Exception {
        Signature signer = Signature.getInstance("SHA256withECDSAinP1363Format");
        signer.initSign(key);
        signer.update(payload.getBytes(StandardCharsets.UTF_8));
        return SealedDeploymentEnvelopeVerifier.base64UrlEncode(signer.sign());
    }

    private static JsonObject jwk(ECPublicKey key) {
        JsonObject jwk = new JsonObject();
        jwk.addProperty("kty", "EC");
        jwk.addProperty("crv", "P-256");
        jwk.addProperty("x", SealedDeploymentEnvelopeVerifier.base64UrlEncode(unsigned(key.getW().getAffineX().toByteArray())));
        jwk.addProperty("y", SealedDeploymentEnvelopeVerifier.base64UrlEncode(unsigned(key.getW().getAffineY().toByteArray())));
        return jwk;
    }

    private static byte[] unsigned(byte[] input) {
        byte[] stripped = input.length > 32 && input[0] == 0 ? Arrays.copyOfRange(input, 1, input.length) : input;
        byte[] out = new byte[32];
        System.arraycopy(stripped, 0, out, 32 - stripped.length, stripped.length);
        return out;
    }

    private static String pem(String type, byte[] der) {
        return "-----BEGIN " + type + "-----\n" + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.US_ASCII))
            .encodeToString(der) + "\n-----END " + type + "-----\n";
    }

    private static KeyPair ec() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            return generator.generateKeyPair();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    private static KeyPair rsa() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(3072);
            return generator.generateKeyPair();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
}
