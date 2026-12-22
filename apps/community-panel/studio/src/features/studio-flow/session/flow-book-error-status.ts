export function readErrorStatus(error: unknown): unknown {
  return typeof error === "object" && error && "status" in error ? error.status : null;
}

export function readErrorResourceKey(error: unknown): unknown {
  const details = typeof error === "object" && error && "details" in error ? error.details : null;
  const envelope = details && typeof details === "object" && "error" in details ? details.error : null;
  return envelope && typeof envelope === "object" && "resourceKey" in envelope ? envelope.resourceKey : null;
}
