package com.apeyron.theatron.packcompiler;

/**
 * One row per exact plugin lane (ADR-0134), mirroring {@code apps/plugin/targets.json} and
 * {@code packages/shared-types/src/plugin-targets.ts}: the lane's Minecraft version, the pack format
 * its client accepts and its protocol number. From 1.21.9 the format carries a minor and
 * {@code pack.mcmeta} declares a {@code min_format}/{@code max_format} range.
 */
enum TargetSpec {
    PAPER_1_21_4("paper-1.21.4", "1.21.4", 46, 0, 769, false),
    PAPER_1_21_6("paper-1.21.6", "1.21.6", 63, 0, 771, false),
    PAPER_1_21_7("paper-1.21.7", "1.21.7", 64, 0, 772, false),
    PAPER_1_21_8("paper-1.21.8", "1.21.8", 64, 0, 772, false),
    PAPER_1_21_10("paper-1.21.10", "1.21.10", 69, 0, 773, true),
    PAPER_1_21_11("paper-1.21.11", "1.21.11", 75, 0, 774, true),
    PAPER_26_1_2("paper-26.1.2", "26.1.2", 84, 0, 775, true),
    PAPER_26_2("paper-26.2", "26.2", 88, 0, 776, true),
    PAPER_26_3("paper-26.3", "26.3", 97, 1, 777, true);

    private final String id;
    private final String minecraftVersion;
    private final int packFormat;
    private final int packFormatMinor;
    private final int protocol;
    private final boolean requiresPackFormatRange;

    TargetSpec(String id, String minecraftVersion, int packFormat, int packFormatMinor, int protocol, boolean requiresPackFormatRange) {
        this.id = id;
        this.minecraftVersion = minecraftVersion;
        this.packFormat = packFormat;
        this.packFormatMinor = packFormatMinor;
        this.protocol = protocol;
        this.requiresPackFormatRange = requiresPackFormatRange;
    }

    String id() { return id; }
    String minecraftVersion() { return minecraftVersion; }
    int packFormat() { return packFormat; }
    int packFormatMinor() { return packFormatMinor; }
    int protocol() { return protocol; }
    boolean requiresPackFormatRange() { return requiresPackFormatRange; }

    static TargetSpec require(String id) {
        for (TargetSpec target : values()) if (target.id.equals(id)) return target;
        throw new CompilationException("target.unsupported", "exactTarget", "unsupported exact target");
    }
}
