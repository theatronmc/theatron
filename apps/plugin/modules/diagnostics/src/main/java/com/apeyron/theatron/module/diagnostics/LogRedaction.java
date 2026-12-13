package com.apeyron.theatron.module.diagnostics;

import java.util.regex.Pattern;

/** Server-side redaction of one log line before it leaves the server (ADR-0129). Player names are kept. */
final class LogRedaction {
    /** The engine's per-line bound; applied after redaction so a cut never splits an unmasked address. */
    static final int MAX_LINE_CHARS = 4096;
    private static final Pattern ESCAPE_SEQUENCES = Pattern.compile(
        "\\u001B\\][^\\u0007\\u001B]*(?:\\u0007|\\u001B\\\\)?"
            + "|(?:\\u001B\\[|\\u009B)[0-?]*[ -/]*[@-~]"
            + "|\\u001B[@-Z\\\\-_]");
    private static final Pattern CONTROL = Pattern.compile("[\\p{Cc}&&[^\\t]]");
    private static final Pattern LINK_TOKEN = Pattern.compile("(?i)(\\btheatron\\s+link\\s+)\\S+");
    private static final Pattern BEARER = Pattern.compile("(?i)\\b(bearer\\s+)[A-Za-z0-9._~+/=-]+");
    private static final String HEX = "[0-9A-Fa-f]{1,4}";
    private static final String IPV4 = "(?:25[0-5]|2[0-4]\\d|[01]?\\d?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|[01]?\\d?\\d)){3}";
    private static final String IPV6_TAIL = "(?:(?:" + HEX + ":){0,5}" + IPV4 + "|" + HEX + "(?::" + HEX + "){0,6})";
    private static final String IPV6 = "(?:(?:" + HEX + ":){7}" + HEX
        + "|" + HEX + "(?::" + HEX + "){0,6}::" + IPV6_TAIL + "?"
        + "|::" + IPV6_TAIL + ")";
    private static final String PORT = "(?::\\d{1,5})?";
    private static final Pattern BRACKETED_IPV6 = Pattern.compile("\\[" + IPV6 + "(?:%[\\w.]+)?\\]" + PORT);
    private static final Pattern BARE_IPV6 = Pattern.compile("(?<![\\w:.])" + IPV6 + "(?:%[\\w.]+)?" + PORT + "(?![\\w:])");
    private static final Pattern BARE_IPV4 = Pattern.compile("(?<![\\w.])" + IPV4 + PORT + "(?!\\d|\\.\\d)");

    private LogRedaction() {}

    static String redactLine(String line) {
        String redacted = redact(line);
        if (redacted.length() <= MAX_LINE_CHARS) return redacted;
        int cut = Character.isHighSurrogate(redacted.charAt(MAX_LINE_CHARS - 1)) ? MAX_LINE_CHARS - 1 : MAX_LINE_CHARS;
        return redacted.substring(0, cut);
    }

    static String redact(String line) {
        String redacted = CONTROL.matcher(ESCAPE_SEQUENCES.matcher(line).replaceAll("")).replaceAll("");
        redacted = LINK_TOKEN.matcher(redacted).replaceAll("$1[redacted]");
        redacted = BEARER.matcher(redacted).replaceAll("$1[redacted]");
        redacted = BRACKETED_IPV6.matcher(redacted).replaceAll("[ip]");
        redacted = BARE_IPV6.matcher(redacted).replaceAll("[ip]");
        return BARE_IPV4.matcher(redacted).replaceAll("[ip]");
    }
}
