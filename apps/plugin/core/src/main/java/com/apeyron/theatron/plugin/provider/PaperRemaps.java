package com.apeyron.theatron.plugin.provider;

import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.Map;

final class PaperRemaps {
    // Paper 1.21.4 build 232. Each verified installation SHA-256 maps to its observed runtime SHA-256.
    private static final PaperRemaps PAPER_1_21_4 = new PaperRemaps(Map.of(
        "28221e8fe7c2fe13b25f8644d659695351ab017c028617d39f62c7b42a90a6a5",
        "200369610feb57ae8235f4e83790967663d7f3e2311ecb6d5f14e63cb7b84180",
        "73b43a46aefc76514b90994532ea18bfd6d92e7bc5dcabbef9049a71778b21b5",
        "37a7bd34d689c9103c6248ec0af77ed34ee146651059feeebfe7196c54c975b4",
        "4771dbe8cbb3ec6a3ee080141361de6d822eac55b55aad7c9e5de031423a6dd7",
        "434d865cb581f66bf93892ec955392daf032b4cf1e265bee94c86a65ed4a286d"
    ));

    static PaperRemaps forTarget(String target) {
        return "paper-1.21.4".equals(target) ? PAPER_1_21_4 : new PaperRemaps(Map.of());
    }

    private final Map<String, String> runtimeHashes;

    PaperRemaps(Map<String, String> runtimeHashes) {
        this.runtimeHashes = Map.copyOf(runtimeHashes);
    }

    static boolean inCache(Path plugins, Path source) {
        return source != null && source.startsWith(plugins.resolve(".paper-remapped"));
    }

    boolean verifies(Path plugins, Path source, Path installed, String digest, String recommended) throws Exception {
        String expected = runtimeHashes.get(digest);
        if (expected == null || !digest.equalsIgnoreCase(recommended)) return false;
        Path cache = plugins.resolve(".paper-remapped");
        return installed.getParent().equals(plugins)
            && source.equals(cache.resolve(installed.getFileName()))
            && !Files.isSymbolicLink(cache)
            && Files.isRegularFile(installed, LinkOption.NOFOLLOW_LINKS)
            && Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS)
            && expected.equals(ProviderResolver.sha256(source));
    }
}
