package com.apeyron.theatron.plugin.files;

import com.apeyron.theatron.api.files.ChangePreview.Hunk;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Contiguous changed line blocks between two versions of a file: common prefix and suffix trimmed, then a
 * Myers diff bounded to {@link #MAX_EDITS}; beyond that bound the trimmed middle is one hunk.
 */
final class LineDiff {
    static final int MAX_EDITS = 500;

    private LineDiff() {}

    /**
     * Compares {@code before} with {@code after} and renders each hunk from the matching lines of
     * {@code shownBefore} and {@code shownAfter}, so masked values never leave the kernel.
     */
    static List<Hunk> hunks(List<String> before, List<String> after, List<String> shownBefore, List<String> shownAfter) {
        int prefix = 0;
        while (prefix < before.size() && prefix < after.size() && before.get(prefix).equals(after.get(prefix))) prefix++;
        int suffix = 0;
        while (suffix < before.size() - prefix && suffix < after.size() - prefix
            && before.get(before.size() - 1 - suffix).equals(after.get(after.size() - 1 - suffix))) suffix++;
        List<String> a = before.subList(prefix, before.size() - suffix);
        List<String> b = after.subList(prefix, after.size() - suffix);

        List<int[]> matches = matches(a, b);
        List<Hunk> hunks = new ArrayList<>();
        int i = 0;
        int j = 0;
        matches.add(new int[] {a.size(), b.size()});
        for (int[] match : matches) {
            if (match[0] > i || match[1] > j) {
                hunks.add(new Hunk(
                    prefix + i + 1,
                    shownBefore.subList(prefix + i, prefix + match[0]),
                    shownAfter.subList(prefix + j, prefix + match[1])));
            }
            i = match[0] + 1;
            j = match[1] + 1;
        }
        return hunks;
    }

    /** Matched line pairs in ascending order; empty when the edit distance exceeds the bound. */
    private static List<int[]> matches(List<String> a, List<String> b) {
        int n = a.size();
        int m = b.size();
        int max = Math.min(n + m, MAX_EDITS);
        int offset = max + 1;
        int[] v = new int[2 * max + 3];
        List<int[]> trace = new ArrayList<>();
        for (int d = 0; d <= max; d++) {
            trace.add(v.clone());
            for (int k = -d; k <= d; k += 2) {
                int x = down(v, offset, k, d) ? v[offset + k + 1] : v[offset + k - 1] + 1;
                int y = x - k;
                while (x < n && y < m && a.get(x).equals(b.get(y))) {
                    x++;
                    y++;
                }
                v[offset + k] = x;
                if (x >= n && y >= m) return backtrack(trace, offset, n, m);
            }
        }
        return new ArrayList<>();
    }

    private static List<int[]> backtrack(List<int[]> trace, int offset, int n, int m) {
        List<int[]> matches = new ArrayList<>();
        int x = n;
        int y = m;
        for (int d = trace.size() - 1; d >= 0; d--) {
            int[] v = trace.get(d);
            int k = x - y;
            int previousK = down(v, offset, k, d) ? k + 1 : k - 1;
            int previousX = d == 0 ? 0 : v[offset + previousK];
            int previousY = d == 0 ? 0 : previousX - previousK;
            while (x > previousX && y > previousY) {
                x--;
                y--;
                matches.add(new int[] {x, y});
            }
            x = previousX;
            y = previousY;
        }
        Collections.reverse(matches);
        return matches;
    }

    private static boolean down(int[] v, int offset, int k, int d) {
        return k == -d || (k != d && v[offset + k - 1] < v[offset + k + 1]);
    }
}
