package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

final class ResourcePackCompiler {
    private static final long MAX_ASSET_BYTES = 32L * 1024 * 1024;
    private static final long MAX_INPUT_BYTES = 256L * 1024 * 1024;
    static final long MAX_OUTPUT_BYTES = 128L * 1024 * 1024;
    private static final Set<String> REQUIREMENTS = Set.of("none", "optional", "required");
    private final Path vanillaPacks;
    private final BedrockConversion.Limits conversionLimits;

    /** As the build worker runs it: the vanilla packs from `THEATRON_VANILLA_PACKS_DIR`. */
    ResourcePackCompiler() {
        this(VanillaPacks.configuredDirectory(), BedrockConversion.Limits.DEFAULT);
    }

    ResourcePackCompiler(Path vanillaPacks, BedrockConversion.Limits conversionLimits) {
        this.vanillaPacks = vanillaPacks;
        this.conversionLimits = conversionLimits;
    }

    CompilationResult compile(CompilerInput input, Path sources, Path output) throws Exception {
        Instant started = Instant.now();
        TargetSpec target = validate(input, sources);
        Files.createDirectories(output);
        Path temporaryZip = Files.createTempFile(output, ".pack-", ".zip");
        try {
            PackEntries entries = new PackEntries();
            BedrockConversion.Request conversion = conversion(input, target, BasePackReader.apply(input.assets(), sources, entries));
            entries.add("pack.mcmeta", packMetadata(target));
            Map<String, List<CompilerInput.SourceAsset>> assets = indexAssets(input.assets());
            List<CompiledItem> items = new ArrayList<>();
            for (CompilerInput.RuntimeResource resource : input.contentResources()) {
                CompiledItem item = compileContent(resource, assets.getOrDefault(resource.key(), List.of()), sources, entries);
                if (input.bedrock()) items.add(item);
            }
            for (CompilerInput.RuntimeResource resource : input.hudResources()) {
                compileHud(resource, assets.getOrDefault(resource.key(), List.of()), sources, entries);
            }
            ContributionBundleReader.apply(input.contributions(), target.id(), sources, entries);
            DeterministicZip.write(entries.values(), temporaryZip);
            long size = Files.size(temporaryZip);
            if (size < 1 || size > MAX_OUTPUT_BYTES) {
                throw new CompilationException("limit.output", "pack.zip", "resource-pack ZIP exceeds its byte limit");
            }
            String artifactSha256 = hash(temporaryZip, "SHA-256");
            String minecraftSha1 = hash(temporaryZip, "SHA-1");
            Path pack = output.resolve("pack.zip");
            moveCompletedPack(temporaryZip, pack);
            List<CompilationResult.Entry> manifest = entries.values().entrySet().stream()
                .map(entry -> new CompilationResult.Entry(
                    entry.getKey(), hash(entry.getValue(), "SHA-256"), entry.getValue().length))
                .toList();
            // Only once the Java pack is in place: the Bedrock half never throws, whatever fails inside it.
            BedrockOutput bedrock = input.bedrock() ? BedrockPack.build(items, conversion, output, started.plus(BedrockPack.BUDGET)) : null;
            return new CompilationResult(
                1,
                target.id(),
                input.compilerVersion(),
                input.presentationInputHash(),
                artifactSha256,
                minecraftSha1,
                deterministicUuid(artifactSha256).toString(),
                size,
                target.packFormat(),
                target.protocol(),
                target.protocol(),
                manifest,
                List.of(),
                bedrock);
        } finally {
            Files.deleteIfExists(temporaryZip);
        }
    }

    /** The uploaded pack goes to Bedrock only with Bedrock Support on; a Java-only build does not keep its files. */
    private BedrockConversion.Request conversion(CompilerInput input, TargetSpec target, Map<String, byte[]> uploaded) {
        return input.bedrock() && uploaded != null ? new BedrockConversion.Request(uploaded, target, vanillaPacks, conversionLimits) : null;
    }

    static void moveCompletedPack(Path source, Path destination) throws IOException {
        try {
            Files.move(source, destination, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (java.nio.file.AtomicMoveNotSupportedException ignored) {
            Files.move(source, destination, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static TargetSpec validate(CompilerInput input, Path sources) throws IOException {
        if (input == null || input.contractVersion() != 1) {
            throw new CompilationException("contract.version", "contractVersion", "compiler contract v1 is required");
        }
        TargetSpec target = TargetSpec.require(input.exactTarget());
        requireHash(input.presentationInputHash(), "presentationInputHash");
        requireHash(input.modulePlanHash(), "modulePlanHash");
        if (input.compilerVersion() == null || !input.compilerVersion().matches("[a-z0-9][a-z0-9._-]{0,63}")) {
            throw new CompilationException("compiler.version", "compilerVersion", "compiler version is invalid");
        }
        if (!REQUIREMENTS.contains(input.requirement())) {
            throw new CompilationException("requirement.invalid", "requirement", "pack requirement is invalid");
        }
        requireList(input.contentResources(), "contentResources", 16_384);
        requireList(input.hudResources(), "hudResources", 256);
        requireList(input.assets(), "assets", PackEntries.MAX_FILES);
        requireList(input.contributions(), "contributions", 128);
        Path root = sources.toAbsolutePath().normalize();
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(root)) {
            throw new CompilationException("sources.invalid", "sources", "source directory is unavailable");
        }
        long total = 0;
        for (CompilerInput.SourceAsset asset : input.assets()) {
            requireHash(asset.sha256(), "assets.sha256");
            if (asset.sizeBytes() < 1 || asset.sizeBytes() > MAX_ASSET_BYTES) {
                throw new CompilationException("limit.asset", asset.sha256(), "source asset exceeds its byte limit");
            }
            total = Math.addExact(total, asset.sizeBytes());
            Path source = sourceFile(root, asset.sha256());
            verifySource(source, asset.sha256(), asset.sizeBytes());
        }
        for (CompilerInput.ModuleContribution contribution : input.contributions()) {
            requireHash(contribution.sha256(), "contributions.sha256");
            if (contribution.contractVersion() != 1 || contribution.sizeBytes() < 1
                || contribution.sizeBytes() > MAX_ASSET_BYTES) {
                throw new CompilationException("contribution.invalid", contribution.owner(), "module contribution is invalid");
            }
            total = Math.addExact(total, contribution.sizeBytes());
            verifySource(sourceFile(root, contribution.sha256()), contribution.sha256(), contribution.sizeBytes());
        }
        if (total > MAX_INPUT_BYTES) {
            throw new CompilationException("limit.input", "assets", "aggregate compiler input exceeds its byte limit");
        }
        validateResources(input, target);
        return target;
    }

    private static void validateResources(CompilerInput input, TargetSpec target) {
        Set<String> keys = new java.util.HashSet<>();
        for (CompilerInput.RuntimeResource resource : concat(input.contentResources(), input.hudResources())) {
            if (resource == null || resource.schemaVersion() != 1 || !namespaced(resource.key())) {
                throw new CompilationException("resource.invalid", "resources", "runtime resource identity is invalid");
            }
            if (!keys.add(resource.key())) {
                throw new CompilationException("resource.duplicate", resource.key(), "runtime resource key is duplicated");
            }
            if (resource.body() == null || !input.presentationInputHash().equals(string(resource.body(), "presentationInputHash"))) {
                throw new CompilationException("presentation.mismatch", resource.key(), "runtime resource presentation hash is inconsistent");
            }
        }
        if (!target.id().equals(input.exactTarget())) {
            throw new CompilationException("target.mismatch", "exactTarget", "compiler target does not match input");
        }
    }

    private static CompiledItem compileContent(
        CompilerInput.RuntimeResource resource,
        List<CompilerInput.SourceAsset> assets,
        Path sources,
        PackEntries entries
    ) throws IOException {
        if (!"theatron:content.item".equals(resource.kind())) {
            throw new CompilationException("resource.kind", resource.key(), "unexpected Content resource kind");
        }
        JsonObject presentation = object(resource.body(), "presentation", resource.key());
        ResourceKey presentationKey = ResourceKey.parse(string(presentation, "key"));
        List<ItemVariants.Variant> variants = ItemVariants.parse(presentation, resource.key());
        Set<String> variantModelIds = new java.util.HashSet<>();
        for (ItemVariants.Variant variant : variants) variantModelIds.add(variant.model());
        // Textures are grouped by the model they belong to: the base (no forModel) and each variant model.
        Map<String, List<CompilerInput.SourceAsset>> texturesByModel = new HashMap<>();
        Map<String, CompilerInput.SourceAsset> models = new HashMap<>();
        CompilerInput.SourceAsset model = null;
        for (CompilerInput.SourceAsset asset : assets) {
            if (!"texture".equals(asset.kind()) && !"model".equals(asset.kind())) {
                throw new CompilationException(
                    "asset.unsupported-kind", asset.bindingId(), "Content asset kind is not supported by compiler v1");
            }
            if ("texture".equals(asset.kind())) {
                String owner = asset.forModel() == null ? "" : asset.forModel();
                if (!owner.isEmpty() && !variantModelIds.contains(owner)) {
                    throw new CompilationException("asset.variant-model", asset.bindingId(), "Texture names a variant model no variant declares");
                }
                texturesByModel.computeIfAbsent(owner, ignored -> new ArrayList<>()).add(asset);
            } else if (variantModelIds.contains(asset.bindingId())) {
                if (models.putIfAbsent(asset.bindingId(), asset) != null) {
                    throw new CompilationException("asset.duplicate-kind", resource.key(), "Content variant model asset is duplicated");
                }
            } else if (model != null) {
                throw new CompilationException("asset.duplicate-kind", resource.key(), "Content model asset is duplicated");
            } else {
                model = asset;
            }
        }
        String modelReference = presentationKey.namespace() + ":" + presentationKey.path();
        CompiledItem.Model base = compileModel(resource.key(), presentationKey, presentationKey.path(), modelReference,
            texturesByModel.getOrDefault("", List.of()), model, sources, entries);
        Map<ItemVariants.Variant, String> variantReferences = new java.util.LinkedHashMap<>();
        List<CompiledItem.VariantModel> variantModels = new ArrayList<>();
        for (ItemVariants.Variant variant : variants) {
            CompilerInput.SourceAsset variantModel = models.get(variant.model());
            if (variantModel == null) {
                throw new CompilationException("variant.model", resource.key(), "Presentation variant names a model asset that is not bound");
            }
            // Under the Item's own path: another Item's key holds no slash, so the sub-folder is this Item's alone.
            String variantPath = presentationKey.path() + "/" + variant.fileName();
            String variantReference = presentationKey.namespace() + ":" + variantPath;
            List<CompilerInput.SourceAsset> textures = texturesByModel.getOrDefault(variant.model(), List.of());
            if (textures.isEmpty()) {
                throw new CompilationException("variant.texture", resource.key(), "Presentation variant model has no texture bound to it");
            }
            variantModels.add(new CompiledItem.VariantModel(variant, compileModel(
                resource.key(), presentationKey, variantPath, variantReference, textures, variantModel, sources, entries)));
            variantReferences.put(variant, variantReference);
        }
        JsonObject definition = new JsonObject();
        if (variants.isEmpty()) {
            definition.add("model", ItemVariants.model(modelReference));
        } else {
            String material = string(object(resource.body(), "carrier", resource.key()), "material");
            definition.add("model", ItemVariants.selector(material, modelReference, variantReferences, resource.key()));
        }
        entries.add("assets/" + presentationKey.namespace() + "/items/" + presentationKey.path() + ".json",
            Json.bytes(definition));
        JsonElement carrier = resource.body().get("carrier");
        JsonElement components = resource.body().get("dataComponents");
        return new CompiledItem(resource.key(), modelReference,
            carrier != null && carrier.isJsonObject() ? optionalString(carrier.getAsJsonObject(), "material") : null,
            optionalString(presentation, "name"),
            components != null && components.isJsonObject() ? components.getAsJsonObject() : new JsonObject(),
            base, variantModels);
    }

    /**
     * One model and its texture set, at `path` under the presentation namespace: the base model at the Item's own
     * path, a variant model under it. A variant is always a model; only the base may be generated from textures.
     */
    private static CompiledItem.Model compileModel(
        String owner,
        ResourceKey presentationKey,
        String path,
        String modelReference,
        List<CompilerInput.SourceAsset> textures,
        CompilerInput.SourceAsset model,
        Path sources,
        PackEntries entries
    ) throws IOException {
        Map<String, CompilerInput.SourceAsset> texturesBySlot = new TreeMap<>();
        Map<String, byte[]> pngBySlot = new HashMap<>();
        for (CompilerInput.SourceAsset texture : textures) {
            String slot = texture.slot();
            if ((slot == null || slot.isBlank()) && textures.size() == 1) slot = "layer0";
            if (slot == null || !slot.matches("layer(?:[0-9]|[12][0-9]|3[0-1])")) {
                throw new CompilationException(
                    "asset.texture-slot", texture.bindingId(),
                    "Texture slots must be unique layer0 through layer31; a lone texture defaults to layer0");
            }
            if (texturesBySlot.putIfAbsent(slot, texture) != null) {
                throw new CompilationException("asset.texture-slot", texture.bindingId(), "Texture slot is duplicated");
            }
            if (!"image/png".equals(texture.mediaType())) {
                throw new CompilationException("asset.texture-format", owner, "Minecraft item textures must be PNG");
            }
            String texturePath = texturePath(path, slot);
            byte[] png = Files.readAllBytes(sourceFile(sources, texture.sha256()));
            pngBySlot.put(slot, png);
            entries.add("assets/" + presentationKey.namespace() + "/textures/" + texturePath + ".png", png);
        }
        if (model != null) {
            if (model.slot() != null && !model.slot().isBlank()) {
                throw new CompilationException("asset.model-slot", model.bindingId(), "Model assets do not accept a texture layer slot");
            }
            if (!"application/json".equals(model.mediaType())) {
                throw new CompilationException("asset.model-format", owner, "Minecraft item models must be JSON");
            }
            Path modelSource = sourceFile(sources, model.sha256());
            if (texturesBySlot.isEmpty()) {
                throw new CompilationException("asset.model-json", owner, "Model requires at least one owned texture");
            }
            List<CompilerInput.SourceAsset> orderedTextures = texturesBySlot.entrySet().stream()
                .sorted(java.util.Comparator.comparingInt(entry -> Integer.parseInt(entry.getKey().substring("layer".length()))))
                .map(Map.Entry::getValue)
                .toList();
            List<String> generatedTextures = orderedTextures.stream()
                .map(texture -> presentationKey.namespace() + ":" + texturePath(path, texture.slot() == null ? "layer0" : texture.slot()))
                .toList();
            JsonObject normalized = ItemModel.parse(Files.readAllBytes(modelSource), modelReference, generatedTextures);
            entries.add("assets/" + presentationKey.namespace() + "/models/" + path + ".json", Json.bytes(normalized));
            List<String> orderedSlots = texturesBySlot.keySet().stream()
                .sorted(java.util.Comparator.comparingInt(slot -> Integer.parseInt(slot.substring("layer".length()))))
                .toList();
            List<CompiledItem.Layer> layers = new ArrayList<>();
            for (int index = 0; index < orderedSlots.size(); index++) {
                layers.add(new CompiledItem.Layer(generatedTextures.get(index), pngBySlot.get(orderedSlots.get(index))));
            }
            return new CompiledItem.Model(normalized, layers);
        } else {
            if (texturesBySlot.size() > 5) {
                throw new CompilationException("asset.texture-slot", owner, "Generated item models support at most layer0 through layer4");
            }
            JsonObject generated = new JsonObject();
            generated.addProperty("parent", "minecraft:item/generated");
            if (!texturesBySlot.isEmpty()) {
                JsonObject layerReferences = new JsonObject();
                texturesBySlot.forEach((slot, texture) -> layerReferences.addProperty(
                    slot,
                    presentationKey.namespace() + ":" + texturePath(path, slot)));
                generated.add("textures", layerReferences);
            }
            entries.add("assets/" + presentationKey.namespace() + "/models/" + path + ".json",
                Json.bytes(generated));
            List<CompiledItem.Layer> layers = new ArrayList<>();
            texturesBySlot.keySet().forEach(slot -> layers.add(new CompiledItem.Layer(
                presentationKey.namespace() + ":" + texturePath(path, slot), pngBySlot.get(slot))));
            return new CompiledItem.Model(generated, layers);
        }
    }

    private static String texturePath(String path, String slot) {
        return "layer0".equals(slot) ? path : path + "_" + slot;
    }

    private static void compileHud(
        CompilerInput.RuntimeResource resource,
        List<CompilerInput.SourceAsset> assets,
        Path sources,
        PackEntries entries
    ) throws IOException {
        if (!"theatron:hud.definition".equals(resource.kind())) {
            throw new CompilationException("resource.kind", resource.key(), "unexpected HUD resource kind");
        }
        for (CompilerInput.SourceAsset asset : assets) {
            if (!"hud".equals(asset.kind()) || asset.logicalPath() == null) {
                throw new CompilationException("asset.hud-path", resource.key(), "HUD assets require a logical pack path");
            }
            entries.add(asset.logicalPath(), Files.readAllBytes(sourceFile(sources, asset.sha256())));
        }
    }

    private static Map<String, List<CompilerInput.SourceAsset>> indexAssets(List<CompilerInput.SourceAsset> assets) {
        Map<String, List<CompilerInput.SourceAsset>> result = new HashMap<>();
        for (CompilerInput.SourceAsset asset : assets) {
            if (!namespaced(asset.ownerKey())) {
                throw new CompilationException("asset.owner", "assets.ownerKey", "asset owner must be namespaced");
            }
            result.computeIfAbsent(asset.ownerKey(), ignored -> new ArrayList<>()).add(asset);
        }
        result.values().forEach(values -> values.sort(Comparator.comparing(CompilerInput.SourceAsset::bindingId)));
        return result;
    }

    /** The lane's `pack.mcmeta`: its format, and the `min_format`/`max_format` range from 1.21.9. */
    static byte[] packMetadata(TargetSpec target) {
        JsonObject pack = new JsonObject();
        pack.addProperty("pack_format", target.packFormat());
        if (target.requiresPackFormatRange()) {
            JsonArray format = new JsonArray();
            format.add(target.packFormat());
            format.add(target.packFormatMinor());
            pack.add("min_format", format.deepCopy());
            pack.add("max_format", format);
        }
        pack.addProperty("description", "Theatron story assets");
        JsonObject root = new JsonObject();
        root.add("pack", pack);
        return Json.bytes(root);
    }

    private static void verifySource(Path source, String expectedHash, long expectedSize) throws IOException {
        if (!Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(source)
            || Files.size(source) != expectedSize || !hash(source, "SHA-256").equals(expectedHash)) {
            throw new CompilationException("source.integrity", expectedHash, "source bytes do not match their manifest");
        }
    }

    private static Path sourceFile(Path sources, String hash) {
        Path root = sources.toAbsolutePath().normalize();
        Path path = root.resolve(hash).normalize();
        if (!path.getParent().equals(root)) {
            throw new CompilationException("source.path", hash, "source path escapes its root");
        }
        return path;
    }

    private static String string(JsonObject object, String field) {
        JsonElement value = object.get(field);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw new CompilationException("field.required", field, "string field is required");
        }
        return value.getAsString();
    }

    private static String optionalString(JsonObject object, String field) {
        JsonElement value = object.get(field);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() ? value.getAsString() : null;
    }

    private static JsonObject object(JsonObject source, String field, String owner) {
        JsonElement value = source.get(field);
        if (value == null || !value.isJsonObject()) {
            throw new CompilationException("field.required", owner + "." + field, "object field is required");
        }
        return value.getAsJsonObject();
    }

    private static boolean namespaced(String value) {
        return value != null && value.matches("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}");
    }

    private static void requireHash(String value, String path) {
        if (value == null || !value.matches("[a-f0-9]{64}")) {
            throw new CompilationException("hash.invalid", path, "SHA-256 is invalid");
        }
    }

    private static void requireList(List<?> value, String path, int max) {
        if (value == null || value.size() > max) {
            throw new CompilationException("limit.list", path, "compiler input list exceeds its limit");
        }
    }

    private static List<CompilerInput.RuntimeResource> concat(
        List<CompilerInput.RuntimeResource> first,
        List<CompilerInput.RuntimeResource> second
    ) {
        List<CompilerInput.RuntimeResource> result = new ArrayList<>(first);
        result.addAll(second);
        return result;
    }

    static String hash(Path path, String algorithm) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance(algorithm);
            try (var input = Files.newInputStream(path)) {
                byte[] buffer = new byte[8192];
                for (int read; (read = input.read(buffer)) >= 0;) digest.update(buffer, 0, read);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    static String hash(byte[] bytes, String algorithm) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance(algorithm).digest(bytes));
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    static UUID deterministicUuid(String sha256) {
        byte[] bytes = HexFormat.of().parseHex(sha256.substring(0, 32));
        bytes[6] = (byte) ((bytes[6] & 0x0f) | 0x50);
        bytes[8] = (byte) ((bytes[8] & 0x3f) | 0x80);
        long high = 0;
        long low = 0;
        for (int index = 0; index < 8; index++) high = (high << 8) | (bytes[index] & 0xffL);
        for (int index = 8; index < 16; index++) low = (low << 8) | (bytes[index] & 0xffL);
        return new UUID(high, low);
    }

    /** A file, or a directory and everything in it; what cannot be deleted is left. */
    static void deleteQuietly(Path root) {
        try (var paths = Files.walk(root)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        } catch (IOException | RuntimeException leftover) {
            // Only disk space: every caller has already finished or failed.
        }
    }

    private record ResourceKey(String namespace, String path) {
        static ResourceKey parse(String value) {
            if (value == null || !value.matches("[a-z0-9][a-z0-9_.-]{0,31}:(?:item/)?[a-z0-9][a-z0-9_./-]{0,95}")) throw new CompilationException("key.invalid", value, "presentation key is invalid");
            int separator = value.indexOf(':');
            return new ResourceKey(value.substring(0, separator), value.substring(separator + 1));
        }
    }
}
