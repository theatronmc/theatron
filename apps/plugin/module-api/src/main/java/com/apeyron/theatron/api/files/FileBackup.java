package com.apeyron.theatron.api.files;

import java.time.Instant;

public record FileBackup(String backupId, Instant createdAt, long size) {}
