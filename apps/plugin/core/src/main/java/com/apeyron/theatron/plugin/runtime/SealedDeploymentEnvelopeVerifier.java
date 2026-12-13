package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeBedrockPackManifest;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import com.google.gson.JsonSyntaxException;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.OAEPParameterSpec;
import java.math.BigInteger;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

/**
 * Java verifier for the Engine's sealed deployment envelope contract.
 *
 * <p>This class validates authenticity and installation binding. It does not persist decrypted
 * bytes; Runtime Snapshot plaintext is handled by the later canonical reader.
 *
 * <p>Signature verification, RSA unwrap and AES-GCM decrypt are CPU/I/O-adjacent work. Call this
 * from the runtime-store executor, never from Paper's main thread.
 */
public final class SealedDeploymentEnvelopeVerifier {

    private final String tenantId;
    private final String serverId;
    private final String installationId;
    private final String wrappingKeyFingerprint;
    private final PublicKey productRootPublicKey;

    public SealedDeploymentEnvelopeVerifier(
        String tenantId,
        String serverId,
        String installationId,
        String wrappingKeyFingerprint,
        PublicKey productRootPublicKey
    ) {
        this.tenantId = require(tenantId, "tenantId");
        this.serverId = require(serverId, "serverId");
        this.installationId = require(installationId, "installationId");
        this.wrappingKeyFingerprint = require(wrappingKeyFingerprint, "wrappingKeyFingerprint");
        this.productRootPublicKey = productRootPublicKey;
        if (productRootPublicKey == null) throw new IllegalArgumentException("productRootPublicKey is required");
    }

    public VerifiedDeploymentEnvelope verify(String rawEnvelope) throws DeploymentEnvelopeException {
        RuntimeThreadGuards.assertNotMainThread("crypto deployment");
        return verifyStructure(rawEnvelope);
    }

    public OpenedDeploymentEnvelope open(String rawEnvelope, PrivateKey installationWrappingPrivateKey)
        throws DeploymentEnvelopeException {
        RuntimeThreadGuards.assertNotMainThread("crypto deployment");
        VerifiedDeploymentEnvelope verified = verifyStructure(rawEnvelope);
        JsonObject envelope = parseObject(rawEnvelope, "deployment envelope is not valid JSON");
        JsonObject metadata = requireObject(envelope, "metadata", "deployment envelope has no metadata");
        JsonObject encryption = requireObject(envelope, "encryption", "deployment envelope has no encryption data");
        SecretKey contentKey = unwrapContentKey(rawEnvelope, installationWrappingPrivateKey);
        byte[] plaintext = decrypt(contentKey,
            base64UrlDecode(requireString(encryption, "iv", "deployment encryption iv is missing")),
            verified.ciphertext(),
            canonicalJson(metadata));
        String plaintextHash = sha256Hex(plaintext);
        if (!"asset".equals(verified.type())) {
            requireEquals(verified.contentHash(), plaintextHash, "deployment snapshot hash is not valid");
        } else {
            String expected = verified.contentHash().startsWith("sha256:")
                ? verified.contentHash().substring("sha256:".length())
                : verified.contentHash();
            requireEquals(expected, plaintextHash, "deployment asset hash is not valid");
        }
        return new OpenedDeploymentEnvelope(verified, plaintext);
    }

    private VerifiedDeploymentEnvelope verifyStructure(String rawEnvelope) throws DeploymentEnvelopeException {
        JsonObject envelope = parseObject(rawEnvelope, "deployment envelope is not valid JSON");
        String signature = requireString(envelope, "signature", "deployment envelope has no signature");
        JsonObject metadata = requireObject(envelope, "metadata", "deployment envelope has no metadata");
        JsonObject encryption = requireObject(envelope, "encryption", "deployment envelope has no encryption data");
        JsonObject keyWrap = requireObject(envelope, "keyWrap", "deployment envelope has no key wrapping data");
        JsonObject signing = requireObject(envelope, "signing", "deployment envelope has no signing data");
        JsonObject certificate = requireObject(signing, "certificate", "deployment signing certificate is missing");

        requireEquals("AES-256-GCM", requireString(encryption, "alg", "deployment encryption algorithm is missing"),
            "deployment encryption algorithm is not supported");
        base64UrlDecode(requireString(encryption, "iv", "deployment encryption iv is missing"));
        requireEquals(128, requireInt(encryption, "tagLengthBits", "deployment encryption tag is missing"),
            "deployment encryption tag is not supported");
        requireEquals("RSA-OAEP-256", requireString(keyWrap, "alg", "deployment key wrapping algorithm is missing"),
            "deployment key wrapping algorithm is not supported");
        requireEquals(wrappingKeyFingerprint,
            requireString(keyWrap, "wrappingKeyFingerprint", "deployment wrapping key is missing"),
            "deployment belongs to another server installation");
        requireEquals("ECDSA-P256-SHA256", requireString(signing, "alg", "deployment signing algorithm is missing"),
            "deployment signing algorithm is not supported");

        verifyMetadata(metadata);
        verifyCertificate(certificate);
        PublicKey signingKey = publicKeyFromJwk(requireObject(certificate, "publicKeyJwk",
            "deployment signing public key is missing"));
        requireEquals(
            requireString(certificate, "subjectKeyId", "deployment signing key id is missing"),
            requireString(signing, "signingKeyId", "deployment signing key id is missing"),
            "deployment signing key does not match its certificate");
        verifyP1363(signingKey, canonicalEnvelopePayload(envelope), signature,
            "deployment envelope signature is not valid");

        byte[] ciphertext = base64UrlDecode(requireString(envelope, "ciphertext",
            "deployment ciphertext is missing"));
        String actualCiphertextHash = sha256Hex(ciphertext);
        requireEquals(
            requireString(encryption, "ciphertextSha256", "deployment ciphertext hash is missing"),
            actualCiphertextHash,
            "deployment ciphertext hash is not valid");

        String type = requireString(metadata, "type", "deployment type is missing");
        String contentHash = "asset".equals(type)
            ? requireString(metadata, "assetHash", "deployment asset hash is missing")
            : requireString(metadata, "runtimeSnapshotContentHash", "deployment snapshot hash is missing");
        long sizeBytes = "asset".equals(type)
            ? requireLong(metadata, "assetSizeBytes", "deployment asset size is missing")
            : requireLong(metadata, "runtimeSnapshotSizeBytes", "deployment snapshot size is missing");

        return new VerifiedDeploymentEnvelope(
            type,
            tenantId,
            serverId,
            installationId,
            requireString(metadata, "acquiredDeploymentId", "deployment acquisition is missing"),
            contentHash,
            sizeBytes,
            ciphertext,
            readAssetRefs(envelope),
            readMaterializationContext(metadata, type, contentHash));
    }

    public SecretKey unwrapContentKey(String rawEnvelope, PrivateKey installationWrappingPrivateKey)
        throws DeploymentEnvelopeException {
        if (installationWrappingPrivateKey == null) {
            throw new DeploymentEnvelopeException("installation private key is missing");
        }
        JsonObject envelope = parseObject(rawEnvelope, "deployment envelope is not valid JSON");
        JsonObject keyWrap = requireObject(envelope, "keyWrap", "deployment envelope has no key wrapping data");
        byte[] wrapped = base64UrlDecode(requireString(keyWrap, "wrappedContentKey",
            "deployment content key is missing"));
        try {
            Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
            cipher.init(Cipher.UNWRAP_MODE, installationWrappingPrivateKey,
                new OAEPParameterSpec(
                    "SHA-256", "MGF1", MGF1ParameterSpec.SHA256, javax.crypto.spec.PSource.PSpecified.DEFAULT));
            return (SecretKey) cipher.unwrap(wrapped, "AES", Cipher.SECRET_KEY);
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException(
                "deployment content key cannot be opened by this installation", e);
        }
    }

    private static byte[] decrypt(SecretKey key, byte[] iv, byte[] ciphertext, String associatedData)
        throws DeploymentEnvelopeException {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            cipher.updateAAD(associatedData.getBytes(StandardCharsets.UTF_8));
            return cipher.doFinal(ciphertext);
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException("deployment cannot be opened for this server", e);
        }
    }

    private void verifyMetadata(JsonObject metadata) throws DeploymentEnvelopeException {
        String type = requireString(metadata, "type", "deployment type is missing");
        if (!"runtime-snapshot".equals(type) && !"asset".equals(type)) {
            throw new DeploymentEnvelopeException("deployment type is not supported");
        }
        int formatVersion = requireInt(metadata, "formatVersion", "deployment format version is missing");
        if ("runtime-snapshot".equals(type) && formatVersion != 2) {
            throw new DeploymentEnvelopeException("deployment format version is not supported");
        }
        if ("asset".equals(type) && formatVersion != 1) {
            throw new DeploymentEnvelopeException("deployment format version is not supported");
        }
        requireEquals(tenantId, requireString(metadata, "tenantId", "deployment tenant is missing"),
            "deployment belongs to another tenant");
        requireEquals(serverId, requireString(metadata, "serverId", "deployment server is missing"),
            "deployment belongs to another server");
        requireEquals(installationId, requireString(metadata, "installationId", "deployment installation is missing"),
            "deployment belongs to another server installation");
        requireString(metadata, "acquiredDeploymentId", "deployment acquisition is missing");
        if ("runtime-snapshot".equals(type)) {
            requireOnlyFields(metadata, Set.of(
                "formatVersion", "type", "tenantId", "serverId", "installationId",
                "acquiredDeploymentId", "runtimeSnapshotContentHash", "runtimeSnapshotSizeBytes",
                "exactTarget", "presentationInputHash", "resourcePack"),
                "deployment runtime metadata field is not supported");
        } else {
            requireOnlyFields(metadata, Set.of(
                "formatVersion", "type", "tenantId", "serverId", "installationId",
                "acquiredDeploymentId", "assetHash", "assetSizeBytes", "mediaType", "logicalPath"),
                "deployment asset metadata field is not supported");
        }
    }

    private static Optional<RuntimeMaterializationContext> readMaterializationContext(
        JsonObject metadata,
        String type,
        String contentHash
    ) throws DeploymentEnvelopeException {
        if (!"runtime-snapshot".equals(type)) {
            return Optional.empty();
        }
        try {
            String presentationInputHash = requireString(
                metadata, "presentationInputHash", "deployment presentation input hash is missing");
            String exactTarget = requireString(metadata, "exactTarget", "deployment exact target is missing");
            JsonObject pack = requireObject(metadata, "resourcePack", "deployment resource pack metadata is missing");
            String packType = requireString(pack, "type", "deployment resource pack type is missing");
            RuntimeResourcePackManifest manifest = switch (packType) {
                case "none" -> {
                    requireOnlyFields(pack, Set.of("type"), "deployment resource pack field is not supported");
                    yield null;
                }
                case "manifest" -> readPackManifest(pack);
                default -> throw new DeploymentEnvelopeException("deployment resource pack type is not supported");
            };
            return Optional.of(RuntimeMaterializationContext.verified(
                requireString(metadata, "acquiredDeploymentId", "deployment acquisition is missing"),
                contentHash,
                exactTarget,
                presentationInputHash,
                manifest));
        } catch (IllegalArgumentException error) {
            throw new DeploymentEnvelopeException(error.getMessage(), error);
        }
    }

    private static RuntimeResourcePackManifest readPackManifest(JsonObject pack)
        throws DeploymentEnvelopeException {
        JsonArray keys = requireArray(pack, "presentationKeys", "resource pack presentation keys are missing");
        requireOnlyFields(pack, Set.of(
            "type", "uuid", "uri", "minecraftSha1", "artifactSha256", "sizeBytes", "required",
            "prompt", "packFormat", "presentationKeys", "bedrock"), "deployment resource pack field is not supported");
        TreeSet<String> presentationKeys = new TreeSet<>();
        String previous = null;
        for (JsonElement key : keys) {
            if (!key.isJsonPrimitive() || !key.getAsJsonPrimitive().isString()) {
                throw new DeploymentEnvelopeException("resource pack presentation key is not valid");
            }
            String value = key.getAsString();
            if (previous != null && previous.compareTo(value) >= 0) {
                throw new DeploymentEnvelopeException("resource pack presentation keys are not canonical");
            }
            presentationKeys.add(value);
            previous = value;
        }
        try {
            return new RuntimeResourcePackManifest(
                UUID.fromString(requireString(pack, "uuid", "resource pack uuid is missing")),
                URI.create(requireString(pack, "uri", "resource pack URI is missing")),
                requireString(pack, "minecraftSha1", "resource pack Minecraft SHA-1 is missing"),
                requireString(pack, "artifactSha256", "resource pack artifact SHA-256 is missing"),
                requireLong(pack, "sizeBytes", "resource pack size is missing"),
                requireBoolean(pack, "required", "resource pack requirement policy is missing"),
                optionalString(pack, "prompt"),
                requireInt(pack, "packFormat", "resource pack format is missing"),
                presentationKeys,
                pack.has("bedrock")
                    ? Optional.of(readBedrockPackManifest(requireObject(pack, "bedrock", "Bedrock Pack manifest is not valid")))
                    : Optional.empty());
        } catch (IllegalArgumentException error) {
            throw new DeploymentEnvelopeException(error.getMessage(), error);
        }
    }

    /** ADR-0152 §3: the Bedrock Pack of the same build, under the same approved-host rule. */
    private static RuntimeBedrockPackManifest readBedrockPackManifest(JsonObject bedrock)
        throws DeploymentEnvelopeException {
        requireOnlyFields(bedrock, Set.of(
            "uri", "sha256", "sizeBytes", "uuid", "version", "mappingsUri", "mappingsSha256", "mappingsSizeBytes"),
            "deployment Bedrock Pack field is not supported");
        JsonArray version = requireArray(bedrock, "version", "Bedrock Pack version is missing");
        List<Integer> parts = new ArrayList<>();
        for (JsonElement part : version) {
            if (!part.isJsonPrimitive() || !part.getAsJsonPrimitive().isNumber()) {
                throw new DeploymentEnvelopeException("Bedrock Pack version is not valid");
            }
            try {
                parts.add(part.getAsBigDecimal().intValueExact());
            } catch (ArithmeticException | NumberFormatException error) {
                throw new DeploymentEnvelopeException("Bedrock Pack version is not valid", error);
            }
        }
        return new RuntimeBedrockPackManifest(
            URI.create(requireString(bedrock, "uri", "Bedrock Pack URI is missing")),
            requireString(bedrock, "sha256", "Bedrock Pack SHA-256 is missing"),
            requireLong(bedrock, "sizeBytes", "Bedrock Pack size is missing"),
            UUID.fromString(requireString(bedrock, "uuid", "Bedrock Pack uuid is missing")),
            parts,
            URI.create(requireString(bedrock, "mappingsUri", "Bedrock mappings URI is missing")),
            requireString(bedrock, "mappingsSha256", "Bedrock mappings SHA-256 is missing"),
            requireLong(bedrock, "mappingsSizeBytes", "Bedrock mappings size is missing"));
    }

    private void verifyCertificate(JsonObject certificate) throws DeploymentEnvelopeException {
        requireEquals(1, requireInt(certificate, "formatVersion", "deployment certificate version is missing"),
            "deployment certificate version is not supported");
        requireEquals("ECDSA-P256-SHA256",
            requireString(certificate, "alg", "deployment certificate algorithm is missing"),
            "deployment certificate algorithm is not supported");
        String rootSignature = requireString(certificate, "rootSignature",
            "deployment certificate signature is missing");
        verifyP1363(productRootPublicKey, canonicalCertificatePayload(certificate), rootSignature,
            "deployment certificate signature is not valid");
    }

    private static List<VerifiedDeploymentEnvelope.AssetRef> readAssetRefs(JsonObject envelope)
        throws DeploymentEnvelopeException {
        JsonElement element = envelope.get("assetEnvelopeRefs");
        if (element == null || element.isJsonNull()) return List.of();
        if (!element.isJsonArray()) throw new DeploymentEnvelopeException("deployment asset list is not valid");
        JsonArray array = element.getAsJsonArray();
        List<VerifiedDeploymentEnvelope.AssetRef> refs = new ArrayList<>();
        for (JsonElement refElement : array) {
            if (!refElement.isJsonObject()) throw new DeploymentEnvelopeException("deployment asset list is not valid");
            JsonObject ref = refElement.getAsJsonObject();
            refs.add(new VerifiedDeploymentEnvelope.AssetRef(
                requireString(ref, "hash", "deployment asset hash is missing"),
                requireString(ref, "mediaType", "deployment asset media type is missing"),
                requireLong(ref, "sizeBytes", "deployment asset size is missing"),
                optionalString(ref, "logicalPath")));
        }
        return List.copyOf(refs);
    }

    private static String canonicalEnvelopePayload(JsonObject envelope) {
        JsonObject copy = envelope.deepCopy();
        copy.remove("signature");
        return canonicalJson(copy);
    }

    private static String canonicalCertificatePayload(JsonObject certificate) {
        JsonObject copy = certificate.deepCopy();
        copy.remove("rootSignature");
        return canonicalJson(copy);
    }

    static String canonicalJson(JsonElement element) {
        return CanonicalJson.serialize(element);
    }

    private static PublicKey publicKeyFromJwk(JsonObject jwk) throws DeploymentEnvelopeException {
        try {
            requireEquals("EC", requireString(jwk, "kty", "deployment public key type is missing"),
                "deployment public key type is not supported");
            requireEquals("P-256", requireString(jwk, "crv", "deployment public key curve is missing"),
                "deployment public key curve is not supported");
            ECParameterSpec parameters = p256Parameters();
            ECPoint point = new ECPoint(
                new BigInteger(1, base64UrlDecode(requireString(jwk, "x", "deployment public key is incomplete"))),
                new BigInteger(1, base64UrlDecode(requireString(jwk, "y", "deployment public key is incomplete"))));
            return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(point, parameters));
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException("deployment public key is not valid", e);
        }
    }

    private static ECParameterSpec p256Parameters() throws GeneralSecurityException {
        var generator = java.security.AlgorithmParameters.getInstance("EC");
        generator.init(new ECGenParameterSpec("secp256r1"));
        return generator.getParameterSpec(ECParameterSpec.class);
    }

    private static void verifyP1363(PublicKey key, String payload, String signature, String error)
        throws DeploymentEnvelopeException {
        try {
            Signature verifier = Signature.getInstance("SHA256withECDSAinP1363Format");
            verifier.initVerify(key);
            verifier.update(payload.getBytes(StandardCharsets.UTF_8));
            if (!verifier.verify(base64UrlDecode(signature))) throw new DeploymentEnvelopeException(error);
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException(error, e);
        }
    }

    public static PublicKey importEcdsaPublicKeyPem(String pem) throws DeploymentEnvelopeException {
        try {
            return KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(pemToDer(pem)));
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException("product root public key is not valid", e);
        }
    }

    static PrivateKey importRsaPrivateKeyPem(String pem) throws DeploymentEnvelopeException {
        try {
            return KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(pemToDer(pem)));
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException("installation private key is not valid", e);
        }
    }

    private static JsonObject parseObject(String raw, String message) throws DeploymentEnvelopeException {
        try {
            JsonElement parsed = JsonParser.parseString(raw);
            if (!parsed.isJsonObject()) throw new DeploymentEnvelopeException(message);
            return parsed.getAsJsonObject();
        } catch (JsonSyntaxException | IllegalStateException e) {
            throw new DeploymentEnvelopeException(message, e);
        }
    }

    private static JsonObject requireObject(JsonObject object, String field, String message)
        throws DeploymentEnvelopeException {
        JsonElement element = object.get(field);
        if (element == null || !element.isJsonObject()) throw new DeploymentEnvelopeException(message);
        return element.getAsJsonObject();
    }

    private static JsonArray requireArray(JsonObject object, String field, String message)
        throws DeploymentEnvelopeException {
        JsonElement element = object.get(field);
        if (element == null || !element.isJsonArray()) throw new DeploymentEnvelopeException(message);
        return element.getAsJsonArray();
    }

    private static void requireOnlyFields(JsonObject object, Set<String> allowed, String message)
        throws DeploymentEnvelopeException {
        for (String field : object.keySet()) if (!allowed.contains(field)) {
            throw new DeploymentEnvelopeException(message + ": " + field);
        }
    }

    private static String requireString(JsonObject object, String field, String message)
        throws DeploymentEnvelopeException {
        JsonElement element = object.get(field);
        if (element == null || !element.isJsonPrimitive()) throw new DeploymentEnvelopeException(message);
        String value = element.getAsString();
        if (value == null || value.isBlank()) throw new DeploymentEnvelopeException(message);
        return value;
    }

    private static String optionalString(JsonObject object, String field) throws DeploymentEnvelopeException {
        JsonElement element = object.get(field);
        if (element == null || element.isJsonNull()) return null;
        if (!element.isJsonPrimitive()) throw new DeploymentEnvelopeException("deployment asset path is not valid");
        return element.getAsString();
    }

    private static int requireInt(JsonObject object, String field, String message)
        throws DeploymentEnvelopeException {
        JsonPrimitive primitive = requirePrimitive(object, field, message);
        if (!primitive.isNumber()) throw new DeploymentEnvelopeException(message);
        try {
            return primitive.getAsBigDecimal().intValueExact();
        } catch (ArithmeticException | NumberFormatException error) {
            throw new DeploymentEnvelopeException(message, error);
        }
    }

    private static long requireLong(JsonObject object, String field, String message)
        throws DeploymentEnvelopeException {
        JsonPrimitive primitive = requirePrimitive(object, field, message);
        if (!primitive.isNumber()) throw new DeploymentEnvelopeException(message);
        try {
            return primitive.getAsBigDecimal().longValueExact();
        } catch (ArithmeticException | NumberFormatException error) {
            throw new DeploymentEnvelopeException(message, error);
        }
    }

    private static boolean requireBoolean(JsonObject object, String field, String message)
        throws DeploymentEnvelopeException {
        JsonPrimitive primitive = requirePrimitive(object, field, message);
        if (!primitive.isBoolean()) throw new DeploymentEnvelopeException(message);
        return primitive.getAsBoolean();
    }

    private static JsonPrimitive requirePrimitive(JsonObject object, String field, String message)
        throws DeploymentEnvelopeException {
        JsonElement element = object.get(field);
        if (element == null || !element.isJsonPrimitive()) throw new DeploymentEnvelopeException(message);
        return element.getAsJsonPrimitive();
    }

    private static void requireEquals(String expected, String actual, String message)
        throws DeploymentEnvelopeException {
        if (!expected.equals(actual)) throw new DeploymentEnvelopeException(message);
    }

    private static void requireEquals(int expected, int actual, String message)
        throws DeploymentEnvelopeException {
        if (expected != actual) throw new DeploymentEnvelopeException(message);
    }

    private static String sha256Hex(byte[] bytes) throws DeploymentEnvelopeException {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder out = new StringBuilder(digest.length * 2);
            for (byte b : digest) out.append(String.format("%02x", b));
            return out.toString();
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException("deployment hash could not be checked", e);
        }
    }

    static String base64UrlEncode(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static byte[] base64UrlDecode(String value) throws DeploymentEnvelopeException {
        try {
            return Base64.getUrlDecoder().decode(value);
        } catch (IllegalArgumentException e) {
            throw new DeploymentEnvelopeException("deployment encoding is not valid", e);
        }
    }

    private static byte[] pemToDer(String pem) {
        String base64 = pem
            .replaceAll("-----BEGIN [^-]+-----", "")
            .replaceAll("-----END [^-]+-----", "")
            .replaceAll("\\s", "");
        return Base64.getDecoder().decode(base64);
    }

    private static String require(String value, String field) {
        if (value == null || value.isBlank()) throw new IllegalArgumentException(field + " is required");
        return value;
    }
}
