package com.apeyron.theatron.plugin.files;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** The text rules of ADR-0130: strict UTF-8, no NUL, split on {@code \n} with a trailing {@code \r} dropped. */
final class TextLines {
    private TextLines() {}

    /** The text, or null when the bytes are not UTF-8 or contain a NUL. */
    static String decode(byte[] bytes) {
        for (byte value : bytes) if (value == 0) return null;
        try {
            return StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes))
                .toString();
        } catch (CharacterCodingException notText) {
            return null;
        }
    }

    /** The bytes, or null when the text holds a NUL or an unpaired surrogate. */
    static byte[] encode(String text) {
        if (text.indexOf('\0') >= 0) return null;
        try {
            ByteBuffer buffer = StandardCharsets.UTF_8.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .encode(CharBuffer.wrap(text));
            byte[] bytes = new byte[buffer.remaining()];
            buffer.get(bytes);
            return bytes;
        } catch (CharacterCodingException notText) {
            return null;
        }
    }

    static List<String> split(String text) {
        List<String> lines = new ArrayList<>();
        int start = 0;
        while (start < text.length()) {
            int end = text.indexOf('\n', start);
            if (end < 0) end = text.length();
            String line = text.substring(start, end);
            lines.add(line.endsWith("\r") ? line.substring(0, line.length() - 1) : line);
            start = end + 1;
        }
        return lines;
    }

    /** The 1-based line holding character {@code offset}. */
    static int lineAt(String text, int offset) {
        int line = 1;
        for (int index = 0; index < offset; index++) if (text.charAt(index) == '\n') line++;
        return line;
    }
}
