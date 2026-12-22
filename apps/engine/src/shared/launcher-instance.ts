export interface LauncherInstance {
  apiOrigin: string;
  panelOrigin: string;
  rootFingerprint: string;
  relayEndpoint?: string;
}

function linkHost(hostname: string) {
  if (hostname.startsWith("[")) return !hostname.startsWith("[::ffff:");
  return hostname.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function launcherInstance(settings: LauncherInstance): LauncherInstance {
  const origins = [settings.apiOrigin, settings.panelOrigin].map((origin) => {
    const url = new URL(origin);
    if (url.origin !== origin || url.port === "0" || !["http:", "https:"].includes(url.protocol)) {
      throw new Error("Launcher requires canonical HTTP or HTTPS origins");
    }
    return url;
  });
  const local = origins.every((url) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
  if (!local && origins.some((url) => url.protocol !== "https:")) {
    throw new Error("Launcher requires HTTPS outside local development");
  }
  const [apiUrl] = origins;
  if (
    !apiUrl ||
    !linkHost(apiUrl.hostname) ||
    settings.apiOrigin.length > 100 ||
    !/^[a-f0-9]{64}$/.test(settings.rootFingerprint)
  ) {
    throw new Error("Invalid Launcher API origin or trust root");
  }
  return settings;
}

// UUIDv8 from the persistent root, independent of domain and signing key changes.
export function instanceId(fingerprint: string) {
  const bytes = Buffer.from(fingerprint, "hex").subarray(0, 16);
  bytes[6] = 0x80 | ((bytes[6] ?? 0) & 0x0f);
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
  const id = bytes.toString("hex");
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join("-");
}
