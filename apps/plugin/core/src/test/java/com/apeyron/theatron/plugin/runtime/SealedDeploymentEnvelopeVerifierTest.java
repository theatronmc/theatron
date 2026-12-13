package com.apeyron.theatron.plugin.runtime;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.interfaces.RSAPrivateKey;
import java.security.spec.MGF1ParameterSpec;
import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class SealedDeploymentEnvelopeVerifierTest {

    @Test
    void matchesTheTypeScriptAssociatedDataGoldenVector() {
        JsonObject metadata = new JsonObject();
        metadata.addProperty("formatVersion", 2);
        metadata.addProperty("type", "runtime-snapshot");
        metadata.addProperty("tenantId", "tenant-0001");
        metadata.addProperty("serverId", "srv-0001");
        metadata.addProperty("installationId", "inst-0001");
        metadata.addProperty("acquiredDeploymentId", "acq-0001");
        metadata.addProperty("runtimeSnapshotContentHash", "a".repeat(64));
        metadata.addProperty("runtimeSnapshotSizeBytes", 13);
        metadata.addProperty("exactTarget", "paper-1.21.4");
        metadata.addProperty("presentationInputHash", "b".repeat(64));
        JsonObject resourcePack = new JsonObject();
        resourcePack.addProperty("type", "none");
        metadata.add("resourcePack", resourcePack);

        assertEquals(
            "{\"acquiredDeploymentId\":\"acq-0001\",\"exactTarget\":\"paper-1.21.4\",\"formatVersion\":2,\"installationId\":\"inst-0001\","
                + "\"presentationInputHash\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\","
                + "\"resourcePack\":{\"type\":\"none\"},"
                + "\"runtimeSnapshotContentHash\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\","
                + "\"runtimeSnapshotSizeBytes\":13,\"serverId\":\"srv-0001\",\"tenantId\":\"tenant-0001\","
                + "\"type\":\"runtime-snapshot\"}",
            SealedDeploymentEnvelopeVerifier.canonicalJson(metadata));
    }

    @Test
    void opensATypeScriptGeneratedAssetEnvelopeFixture() throws Exception {
        JsonObject fixture = JsonParser.parseString(new String(
            Objects.requireNonNull(getClass().getResourceAsStream(
                "/sealed-runtime-envelope.fixture.json")).readAllBytes(),
            StandardCharsets.UTF_8)).getAsJsonObject();
        SealedDeploymentEnvelopeVerifier verifier = new SealedDeploymentEnvelopeVerifier(
            fixture.get("tenantId").getAsString(),
            fixture.get("serverId").getAsString(),
            fixture.get("installationId").getAsString(),
            fixture.get("wrappingKeyFingerprint").getAsString(),
            SealedDeploymentEnvelopeVerifier.importEcdsaPublicKeyPem(
                fixture.get("productRootPublicKeyPem").getAsString()));

        OpenedDeploymentEnvelope opened = verifier.open(
            fixture.getAsJsonObject("assetEnvelope").toString(),
            SealedDeploymentEnvelopeVerifier.importRsaPrivateKeyPem(
                fixture.get("installationPrivateKeyPem").getAsString()));

        assertArrayEquals(
            SealedDeploymentEnvelopeVerifier.base64UrlDecode(fixture.get("assetPlaintext").getAsString()),
            opened.plaintext());
        assertEquals("acquired-fixture", opened.verified().acquiredDeploymentId());
        assertEquals("asset", opened.verified().type());
    }

    @Test
    void verifiesASignedRuntimeEnvelopeAndUnwrapsTheInstallationContentKey() throws Exception {
        Fixture fixture = Fixture.create();
        String envelope = fixture.runtimeEnvelope();

        VerifiedDeploymentEnvelope verified = fixture.verifier().verify(envelope);
        OpenedDeploymentEnvelope opened = fixture.verifier().open(envelope, fixture.installation.getPrivate());

        assertEquals("runtime-snapshot", verified.type());
        assertEquals("tenant-1", verified.tenantId());
        assertEquals("server-1", verified.serverId());
        assertEquals("installation-1", verified.installationId());
        assertEquals("acquired-1", verified.acquiredDeploymentId());
        assertEquals(Fixture.sha256Hex(fixture.plaintext), verified.contentHash());
        assertEquals("paper-1.21.4", verified.materializationContext().orElseThrow().exactTarget());
        assertArrayEquals(fixture.ciphertext, verified.ciphertext());
        assertArrayEquals(fixture.plaintext, opened.plaintext());
        assertEquals(1, verified.assetRefs().size());
        assertEquals("sha256:asset-a", verified.assetRefs().getFirst().hash());
    }

    @Test
    void rejectsTamperedCiphertextBeforeItCanBeStaged() throws Exception {
        Fixture fixture = Fixture.create();
        JsonObject envelope = Fixture.parse(fixture.runtimeEnvelope());
        envelope.addProperty("ciphertext", SealedDeploymentEnvelopeVerifier.base64UrlEncode(new byte[] {9, 9, 9}));

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> fixture.verifier().verify(envelope.toString()));

        assertEquals("deployment envelope signature is not valid", error.getMessage());
    }

    @Test
    void rejectsCiphertextThatDoesNotDecryptAgainstMetadataAssociatedData() throws Exception {
        Fixture fixture = Fixture.create();
        JsonObject envelope = Fixture.parse(fixture.runtimeEnvelope());
        envelope.getAsJsonObject("metadata").addProperty("runtimeSnapshotSizeBytes", 20);
        envelope.addProperty("signature", Fixture.sign(fixture.deployment.getPrivate(),
            SealedDeploymentEnvelopeVerifier.canonicalJson(Fixture.without(envelope, "signature"))));

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> fixture.verifier().open(envelope.toString(), fixture.installation.getPrivate()));

        assertEquals("deployment cannot be opened for this server", error.getMessage());
    }

    @Test
    void rejectsPlaintextWhoseHashDoesNotMatchTheRuntimeSnapshotHash() throws Exception {
        Fixture fixture = Fixture.create();
        String envelope = fixture.runtimeEnvelopeWithDeclaredHash("b".repeat(64));

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> fixture.verifier().open(envelope, fixture.installation.getPrivate()));

        assertEquals("deployment snapshot hash is not valid", error.getMessage());
    }

    @Test
    void rejectsACertificateSignedByAnotherProductRoot() throws Exception {
        Fixture fixture = Fixture.create();
        KeyPair otherRoot = Fixture.ecKeyPair();
        SealedDeploymentEnvelopeVerifier verifier = new SealedDeploymentEnvelopeVerifier(
            "tenant-1", "server-1", "installation-1", "wrap-key-1", otherRoot.getPublic());

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> verifier.verify(fixture.runtimeEnvelope()));

        assertEquals("deployment certificate signature is not valid", error.getMessage());
    }

    @Test
    void rejectsAnEnvelopeForAnotherInstallation() throws Exception {
        Fixture fixture = Fixture.create();
        SealedDeploymentEnvelopeVerifier verifier = new SealedDeploymentEnvelopeVerifier(
            "tenant-1", "server-1", "installation-other", "wrap-key-1", fixture.root.getPublic());

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> verifier.verify(fixture.runtimeEnvelope()));

        assertEquals("deployment belongs to another server installation", error.getMessage());
    }

    @Test
    void rejectsRuntimeEnvelopeVersionOne() throws Exception {
        Fixture fixture = Fixture.create();
        JsonObject envelope = Fixture.parse(fixture.runtimeEnvelope());
        envelope.getAsJsonObject("metadata").addProperty("formatVersion", 1);
        envelope.addProperty("signature", Fixture.sign(fixture.deployment.getPrivate(),
            SealedDeploymentEnvelopeVerifier.canonicalJson(Fixture.without(envelope, "signature"))));

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> fixture.verifier().open(envelope.toString(), fixture.installation.getPrivate()));

        assertEquals("deployment format version is not supported", error.getMessage());
    }

    @Test
    void rejectsFractionalIntegerMetadata() throws Exception {
        Fixture fixture = Fixture.create();
        JsonObject fractionalVersion = Fixture.parse(fixture.runtimeEnvelope());
        fractionalVersion.getAsJsonObject("metadata").addProperty("formatVersion", 2.5);
        fractionalVersion.addProperty("signature", Fixture.sign(fixture.deployment.getPrivate(),
            SealedDeploymentEnvelopeVerifier.canonicalJson(Fixture.without(fractionalVersion, "signature"))));

        DeploymentEnvelopeException version = assertThrows(DeploymentEnvelopeException.class,
            () -> fixture.verifier().verify(fractionalVersion.toString()));
        assertEquals("deployment format version is missing", version.getMessage());

        JsonObject fractionalSize = Fixture.parse(fixture.runtimeEnvelope());
        fractionalSize.getAsJsonObject("metadata").addProperty("runtimeSnapshotSizeBytes", 13.5);
        fractionalSize.addProperty("signature", Fixture.sign(fixture.deployment.getPrivate(),
            SealedDeploymentEnvelopeVerifier.canonicalJson(Fixture.without(fractionalSize, "signature"))));

        DeploymentEnvelopeException size = assertThrows(DeploymentEnvelopeException.class,
            () -> fixture.verifier().verify(fractionalSize.toString()));
        assertEquals("deployment snapshot size is missing", size.getMessage());
    }

    @Test
    void exposesTheBedrockPackManifestOfTheSharedFixture() throws Exception {
        Fixture fixture = Fixture.create();

        VerifiedDeploymentEnvelope verified = fixture.verifier().verify(
            fixture.runtimeEnvelopeWithPack(Fixture.bedrockFixturePack()));

        var bedrock = verified.materializationContext().orElseThrow().resourcePack().orElseThrow().bedrock().orElseThrow();
        assertEquals("1".repeat(64), bedrock.sha256());
        assertEquals(2048, bedrock.sizeBytes());
        assertEquals("123e4567-e89b-42d3-a456-426614174002", bedrock.uuid().toString());
        assertEquals(List.of(1, 2, 3), bedrock.version());
        assertEquals("2".repeat(64), bedrock.mappingsSha256());
        assertEquals(512, bedrock.mappingsSizeBytes());
        assertTrue(bedrock.mappingsUri().toString().endsWith("/bedrock/" + "2".repeat(64) + ".json"));
    }

    @Test
    void refusesABedrockPackOffTheApprovedHostOrWithABadHashVersionOrField() throws Exception {
        Fixture fixture = Fixture.create();
        Map<String, Consumer<JsonObject>> tampering = new LinkedHashMap<>();
        tampering.put("Bedrock Pack URI is not on the approved HTTPS origin",
            bedrock -> bedrock.addProperty("uri", "https://storage.example.com/pack.mcpack"));
        tampering.put("Bedrock mappings URI is not on the approved HTTPS origin",
            bedrock -> bedrock.addProperty("mappingsUri", "http://theatron-assets.s3.de.io.cloud.ovh.net/m.json"));
        tampering.put("Bedrock Pack SHA-256 is not valid", bedrock -> bedrock.addProperty("sha256", "A".repeat(64)));
        tampering.put("Bedrock mappings SHA-256 is not valid", bedrock -> bedrock.addProperty("mappingsSha256", "1"));
        tampering.put("Bedrock Pack version is three non-negative integers", bedrock -> {
            var version = new JsonArray();
            version.add(1);
            version.add(2);
            bedrock.add("version", version);
        });
        tampering.put("Bedrock Pack version is not valid", bedrock -> {
            var version = new JsonArray();
            version.add(1);
            version.add(2.5);
            version.add(3);
            bedrock.add("version", version);
        });
        tampering.put("deployment Bedrock Pack field is not supported: contentKey",
            bedrock -> bedrock.addProperty("contentKey", "secret"));

        for (var entry : tampering.entrySet()) {
            JsonObject pack = Fixture.bedrockFixturePack();
            entry.getValue().accept(pack.getAsJsonObject("bedrock"));
            DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
                () -> fixture.verifier().verify(fixture.runtimeEnvelopeWithPack(pack)), entry.getKey());
            assertEquals(entry.getKey(), error.getMessage());
        }
    }

    @Test
    void refusesToUnwrapWithAnotherInstallationPrivateKey() throws Exception {
        Fixture fixture = Fixture.create();
        KeyPair otherInstallation = Fixture.rsaKeyPair();

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> fixture.verifier().unwrapContentKey(fixture.runtimeEnvelope(),
                (RSAPrivateKey) otherInstallation.getPrivate()));

        assertEquals("deployment content key cannot be opened by this installation", error.getMessage());
    }

    private static final class Fixture {
        private final KeyPair root;
        private final KeyPair deployment;
        private final KeyPair installation;
        private final SecretKey contentKey;
        private final byte[] plaintext;
        private final byte[] iv;
        private final byte[] ciphertext;

        private Fixture(
            KeyPair root,
            KeyPair deployment,
            KeyPair installation,
            SecretKey contentKey,
            byte[] plaintext,
            byte[] iv,
            byte[] ciphertext
        ) {
            this.root = root;
            this.deployment = deployment;
            this.installation = installation;
            this.contentKey = contentKey;
            this.plaintext = plaintext;
            this.iv = iv;
            this.ciphertext = ciphertext;
        }

        static Fixture create() throws Exception {
            KeyPair root = ecKeyPair();
            KeyPair deployment = ecKeyPair();
            KeyPair installation = rsaKeyPair();
            KeyGenerator keys = KeyGenerator.getInstance("AES");
            keys.init(256);
            SecretKey contentKey = keys.generateKey();
            byte[] plaintext = "runtime:hello".getBytes(StandardCharsets.UTF_8);
            byte[] iv = new byte[] {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
            byte[] ciphertext = encrypt(contentKey, iv, plaintext, metadataJson(sha256Hex(plaintext)));
            return new Fixture(root, deployment, installation, contentKey, plaintext, iv, ciphertext);
        }

        SealedDeploymentEnvelopeVerifier verifier() {
            return new SealedDeploymentEnvelopeVerifier(
                "tenant-1", "server-1", "installation-1", "wrap-key-1", root.getPublic());
        }

        String runtimeEnvelope() throws Exception {
            JsonObject envelope = unsignedEnvelope(sha256Hex(plaintext), metadataJson(sha256Hex(plaintext)));
            envelope.addProperty("signature", sign(deployment.getPrivate(),
                SealedDeploymentEnvelopeVerifier.canonicalJson(without(envelope, "signature"))));
            return envelope.toString();
        }

        /** Signed over metadata carrying {@code resourcePack}; verify() never decrypts, so no AAD rebuild. */
        String runtimeEnvelopeWithPack(JsonObject resourcePack) throws Exception {
            JsonObject envelope = unsignedEnvelope(sha256Hex(plaintext), metadataJson(sha256Hex(plaintext)));
            envelope.getAsJsonObject("metadata").add("resourcePack", resourcePack);
            envelope.addProperty("signature", sign(deployment.getPrivate(),
                SealedDeploymentEnvelopeVerifier.canonicalJson(without(envelope, "signature"))));
            return envelope.toString();
        }

        /** The resource pack of the envelope metadata fixture shared with packages/shared-types. */
        static JsonObject bedrockFixturePack() throws Exception {
            try (var input = SealedDeploymentEnvelopeVerifierTest.class.getResourceAsStream(
                "/v1/runtime-envelope-v2-bedrock.metadata.json")) {
                return parse(new String(Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8))
                    .getAsJsonObject("resourcePack");
            }
        }

        String runtimeEnvelopeWithDeclaredHash(String declaredHash) throws Exception {
            JsonObject envelope = unsignedEnvelope(declaredHash, metadataJson(declaredHash));
            envelope.addProperty("signature", sign(deployment.getPrivate(),
                SealedDeploymentEnvelopeVerifier.canonicalJson(without(envelope, "signature"))));
            return envelope.toString();
        }

        private JsonObject unsignedEnvelope(String declaredHash, String associatedData) throws Exception {
            JsonObject metadata = object();
            metadata.addProperty("formatVersion", 2);
            metadata.addProperty("type", "runtime-snapshot");
            metadata.addProperty("tenantId", "tenant-1");
            metadata.addProperty("serverId", "server-1");
            metadata.addProperty("installationId", "installation-1");
            metadata.addProperty("acquiredDeploymentId", "acquired-1");
            metadata.addProperty("runtimeSnapshotContentHash", declaredHash);
            metadata.addProperty("runtimeSnapshotSizeBytes", plaintext.length);
            metadata.addProperty("exactTarget", "paper-1.21.4");
            metadata.addProperty("presentationInputHash", "a".repeat(64));
            JsonObject resourcePack = object();
            resourcePack.addProperty("type", "none");
            metadata.add("resourcePack", resourcePack);

            byte[] sealed = encrypt(contentKey, iv, plaintext, associatedData);

            JsonObject encryption = object();
            encryption.addProperty("alg", "AES-256-GCM");
            encryption.addProperty("iv", SealedDeploymentEnvelopeVerifier.base64UrlEncode(iv));
            encryption.addProperty("tagLengthBits", 128);
            encryption.addProperty("ciphertextSha256", sha256Hex(sealed));

            JsonObject keyWrap = object();
            keyWrap.addProperty("alg", "RSA-OAEP-256");
            keyWrap.addProperty("wrappingKeyFingerprint", "wrap-key-1");
            keyWrap.addProperty("wrappedContentKey", wrappedContentKey());

            JsonObject certificate = certificate();
            JsonObject signing = object();
            signing.addProperty("alg", "ECDSA-P256-SHA256");
            signing.addProperty("signingKeyId", "deployment-key-1");
            signing.add("certificate", certificate);

            JsonObject assetRef = object();
            assetRef.addProperty("hash", "sha256:asset-a");
            assetRef.addProperty("mediaType", "image/png");
            assetRef.addProperty("sizeBytes", 44);
            assetRef.addProperty("logicalPath", "textures/a.png");
            var assetRefs = new JsonArray();
            assetRefs.add(assetRef);

            JsonObject envelope = object();
            envelope.add("metadata", metadata);
            envelope.add("encryption", encryption);
            envelope.add("keyWrap", keyWrap);
            envelope.addProperty("ciphertext", SealedDeploymentEnvelopeVerifier.base64UrlEncode(sealed));
            envelope.add("signing", signing);
            envelope.add("assetEnvelopeRefs", assetRefs);
            return envelope;
        }

        private JsonObject certificate() throws Exception {
            JsonObject certificate = object();
            certificate.addProperty("formatVersion", 1);
            certificate.addProperty("subjectKeyId", "deployment-key-1");
            certificate.addProperty("issuerKeyId", "product-root-1");
            certificate.addProperty("alg", "ECDSA-P256-SHA256");
            certificate.add("publicKeyJwk", jwk((ECPublicKey) deployment.getPublic()));
            certificate.addProperty("issuedAt", Instant.parse("2026-08-20T00:00:00Z").toString());
            certificate.addProperty("rootSignature", sign(root.getPrivate(),
                SealedDeploymentEnvelopeVerifier.canonicalJson(certificate)));
            return certificate;
        }

        private String wrappedContentKey() throws Exception {
            Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
            cipher.init(Cipher.WRAP_MODE, installation.getPublic(),
                new javax.crypto.spec.OAEPParameterSpec(
                    "SHA-256", "MGF1", MGF1ParameterSpec.SHA256, javax.crypto.spec.PSource.PSpecified.DEFAULT));
            return SealedDeploymentEnvelopeVerifier.base64UrlEncode(cipher.wrap(contentKey));
        }

        static JsonObject parse(String raw) {
            return com.google.gson.JsonParser.parseString(raw).getAsJsonObject();
        }

        static KeyPair ecKeyPair() throws Exception {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new java.security.spec.ECGenParameterSpec("secp256r1"));
            return generator.generateKeyPair();
        }

        static KeyPair rsaKeyPair() throws Exception {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(3072);
            return generator.generateKeyPair();
        }

        private static JsonObject jwk(ECPublicKey key) {
            JsonObject jwk = object();
            jwk.addProperty("kty", "EC");
            jwk.addProperty("crv", "P-256");
            jwk.addProperty("x", SealedDeploymentEnvelopeVerifier.base64UrlEncode(
                fixedUnsigned(key.getW().getAffineX().toByteArray(), 32)));
            jwk.addProperty("y", SealedDeploymentEnvelopeVerifier.base64UrlEncode(
                fixedUnsigned(key.getW().getAffineY().toByteArray(), 32)));
            return jwk;
        }

        private static byte[] fixedUnsigned(byte[] input, int size) {
            byte[] stripped = input.length > size && input[0] == 0
                ? Arrays.copyOfRange(input, 1, input.length)
                : input;
            if (stripped.length == size) return stripped;
            byte[] out = new byte[size];
            System.arraycopy(stripped, 0, out, size - stripped.length, stripped.length);
            return out;
        }

        private static String sign(PrivateKey privateKey, String payload) throws Exception {
            Signature signer = Signature.getInstance("SHA256withECDSAinP1363Format");
            signer.initSign(privateKey);
            signer.update(payload.getBytes(StandardCharsets.UTF_8));
            return SealedDeploymentEnvelopeVerifier.base64UrlEncode(signer.sign());
        }

        private static String sha256Hex(byte[] bytes) throws Exception {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder out = new StringBuilder(digest.length * 2);
            for (byte b : digest) out.append(String.format("%02x", b));
            return out.toString();
        }

        private static JsonObject without(JsonObject source, String field) {
            JsonObject copy = source.deepCopy();
            copy.remove(field);
            return copy;
        }

        private static String metadataJson(String declaredHash) {
            JsonObject metadata = object();
            metadata.addProperty("formatVersion", 2);
            metadata.addProperty("type", "runtime-snapshot");
            metadata.addProperty("tenantId", "tenant-1");
            metadata.addProperty("serverId", "server-1");
            metadata.addProperty("installationId", "installation-1");
            metadata.addProperty("acquiredDeploymentId", "acquired-1");
            metadata.addProperty("runtimeSnapshotContentHash", declaredHash);
            metadata.addProperty("runtimeSnapshotSizeBytes", "runtime:hello".getBytes(StandardCharsets.UTF_8).length);
            metadata.addProperty("exactTarget", "paper-1.21.4");
            metadata.addProperty("presentationInputHash", "a".repeat(64));
            JsonObject resourcePack = object();
            resourcePack.addProperty("type", "none");
            metadata.add("resourcePack", resourcePack);
            return SealedDeploymentEnvelopeVerifier.canonicalJson(metadata);
        }

        private static byte[] encrypt(SecretKey key, byte[] iv, byte[] plaintext, String associatedData)
            throws Exception {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
            cipher.updateAAD(associatedData.getBytes(StandardCharsets.UTF_8));
            return cipher.doFinal(plaintext);
        }

        private static JsonObject object() {
            return new JsonObject();
        }
    }
}
