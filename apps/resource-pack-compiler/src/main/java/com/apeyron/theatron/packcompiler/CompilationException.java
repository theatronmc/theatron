package com.apeyron.theatron.packcompiler;

final class CompilationException extends RuntimeException {
    private final String code;
    private final String path;

    CompilationException(String code, String path, String message) {
        super(message);
        this.code = code;
        this.path = path;
    }

    String code() { return code; }
    String path() { return path; }
}
