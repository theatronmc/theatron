package com.apeyron.theatron.plugin.runtime;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

public final class InstallationIdentityStore {

    private static final Gson GSON = new Gson();
    private final PrivateJsonFile file;

    public InstallationIdentityStore(Path file) {
        this.file = new PrivateJsonFile(file);
    }

    public Optional<InstallationIdentity> load() {
        try {
            String content = file.read().orElse(null);
            if (content == null) return Optional.empty();
            JsonObject json = JsonParser.parseString(content).getAsJsonObject();
            return Optional.of(new InstallationIdentity(
                string(json, "installationId"),
                string(json, "tenantId"),
                string(json, "serverId"),
                string(json, "proofKeyFingerprint"),
                string(json, "wrappingKeyFingerprint"),
                string(json, "serverToken"),
                string(json, "proofPrivateKeyPem"),
                string(json, "wrappingPrivateKeyPem")));
        } catch (RuntimeException | IOException e) {
            return Optional.empty();
        }
    }

    public boolean exists() {
        return file.exists();
    }

    public InstallationIdentity loadRequired() throws IOException {
        try {
            String content = file.read().orElseThrow(() -> new IOException("Installation identity is missing."));
            JsonObject json = JsonParser.parseString(content).getAsJsonObject();
            return new InstallationIdentity(
                string(json, "installationId"),
                string(json, "tenantId"),
                string(json, "serverId"),
                string(json, "proofKeyFingerprint"),
                string(json, "wrappingKeyFingerprint"),
                string(json, "serverToken"),
                string(json, "proofPrivateKeyPem"),
                string(json, "wrappingPrivateKeyPem"));
        } catch (RuntimeException error) {
            throw new IOException("Installation identity is unreadable.", error);
        }
    }

    public void save(InstallationIdentity identity) throws IOException {
        JsonObject json = new JsonObject();
        json.addProperty("installationId", identity.installationId());
        json.addProperty("tenantId", identity.tenantId());
        json.addProperty("serverId", identity.serverId());
        json.addProperty("proofKeyFingerprint", identity.proofKeyFingerprint());
        json.addProperty("wrappingKeyFingerprint", identity.wrappingKeyFingerprint());
        json.addProperty("serverToken", identity.serverToken());
        json.addProperty("proofPrivateKeyPem", identity.proofPrivateKeyPem());
        json.addProperty("wrappingPrivateKeyPem", identity.wrappingPrivateKeyPem());
        file.write(GSON.toJson(json));
    }

    public void delete() throws IOException {
        file.delete();
    }

    public static GeneratedKeys generateKeys() throws GeneralSecurityException {
        KeyPairGenerator proofGenerator = KeyPairGenerator.getInstance("Ed25519");
        KeyPair proof = proofGenerator.generateKeyPair();
        KeyPairGenerator wrappingGenerator = KeyPairGenerator.getInstance("RSA");
        wrappingGenerator.initialize(3072);
        KeyPair wrapping = wrappingGenerator.generateKeyPair();
        return new GeneratedKeys(
            pem("PUBLIC KEY", proof.getPublic().getEncoded()),
            pem("PRIVATE KEY", proof.getPrivate().getEncoded()),
            pem("PUBLIC KEY", wrapping.getPublic().getEncoded()),
            pem("PRIVATE KEY", wrapping.getPrivate().getEncoded()));
    }

    public static InstallationProofSigner proofSigner(InstallationIdentity identity) {
        return (method, path, body) -> {
            try {
                String timestamp = java.time.Instant.now().toString();
                String nonce = UUID.randomUUID().toString();
                String bodyHash = sha256Hex(body == null ? new byte[0] : body);
                String payload = method.toUpperCase(java.util.Locale.ROOT)
                    + "\n" + path
                    + "\n" + timestamp
                    + "\n" + nonce
                    + "\n" + bodyHash;
                Signature signature = Signature.getInstance("Ed25519");
                signature.initSign(ed25519PrivateKey(identity.proofPrivateKeyPem()));
                signature.update(payload.getBytes(StandardCharsets.UTF_8));
                Map<String, String> headers = new LinkedHashMap<>();
                headers.put("x-theatron-proof-timestamp", timestamp);
                headers.put("x-theatron-proof-nonce", nonce);
                headers.put("x-theatron-proof-body-sha256", bodyHash);
                headers.put("x-theatron-proof-signature", base64Url(signature.sign()));
                return headers;
            } catch (GeneralSecurityException e) {
                throw new IllegalStateException("Installation proof key is not readable.", e);
            }
        };
    }

    public static PrivateKey wrappingPrivateKey(InstallationIdentity identity)
        throws DeploymentEnvelopeException {
        return SealedDeploymentEnvelopeVerifier.importRsaPrivateKeyPem(identity.wrappingPrivateKeyPem());
    }

    public record GeneratedKeys(
        String proofPublicKeyPem,
        String proofPrivateKeyPem,
        String wrappingPublicKeyPem,
        String wrappingPrivateKeyPem
    ) {}

    private static String string(JsonObject json, String field) {
        var value = json.get(field);
        if (value == null || !value.isJsonPrimitive() || value.getAsString().isBlank()) {
            throw new IllegalArgumentException("missing " + field);
        }
        return value.getAsString();
    }

    private static PrivateKey ed25519PrivateKey(String pem) throws GeneralSecurityException {
        return KeyFactory.getInstance("Ed25519")
            .generatePrivate(new PKCS8EncodedKeySpec(pemToDer(pem)));
    }

    private static String pem(String label, byte[] der) {
        String body = Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.US_ASCII))
            .encodeToString(der);
        return "-----BEGIN " + label + "-----\n" + body + "\n-----END " + label + "-----\n";
    }

    private static byte[] pemToDer(String pem) {
        String base64 = pem
            .replaceAll("-----BEGIN [^-]+-----", "")
            .replaceAll("-----END [^-]+-----", "")
            .replaceAll("\\s", "");
        return Base64.getDecoder().decode(base64);
    }

    private static String base64Url(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String sha256Hex(byte[] bytes) throws GeneralSecurityException {
        byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder out = new StringBuilder(digest.length * 2);
        for (byte b : digest) out.append(String.format("%02x", b));
        return out.toString();
    }

}
