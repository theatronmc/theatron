"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch, apiRequest } from "@/lib/api-transport";

const endpoint = "/community/reporting";
interface Settings {
  enabled: boolean;
  locked: boolean;
  delivery: "off" | "pending-review";
}

const en = {
  title: "Installation reports",
  notice:
    "Theatron would receive weekly activity and publication ranges to improve reliability. The first report would follow seven full UTC days. It includes the release family and profile. The recipient could see the source IP. This setting is independent of account preferences.",
  label: "Allow installation reporting",
  paused: "Delivery paused pending review.",
  off: "Reporting is off.",
  locked: "Reporting is disabled by the installation environment.",
  preview: "Preview report",
  error: "Could not verify reporting settings. Reload and try again.",
};

const it = {
  title: "Report di installazione",
  notice:
    "Theatron riceverebbe ogni settimana intervalli di attività e pubblicazioni per migliorare l’affidabilità. Il primo report seguirebbe sette giorni UTC completi. Include la famiglia di versioni e il profilo. Il destinatario potrebbe vedere l’IP di origine. Questa scelta è indipendente dalle preferenze dell’account.",
  label: "Consenti report di installazione",
  paused: "Invio sospeso in attesa di revisione.",
  off: "Report disattivati.",
  locked: "Report disattivati dalla configurazione dell’installazione.",
  preview: "Anteprima del report",
  error: "Impossibile verificare le impostazioni. Ricarica e riprova.",
};

function statusNote(settings: Settings, copy: typeof en): string {
  if (settings.locked) return copy.locked;
  return settings.delivery === "off" ? copy.off : copy.paused;
}

export function ReportingSettings() {
  const copy = useLocale() === "it" ? it : en;
  const [settings, setSettings] = useState<Settings>();
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<Settings>(endpoint, { signal: controller.signal }).then(setSettings, (error) => {
      if (!controller.signal.aborted && !(error instanceof ApiError && error.status === 403)) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  async function update(enabled?: boolean) {
    setBusy(true);
    setPreview("");
    try {
      if (enabled === undefined) {
        const response = await apiRequest(endpoint + "/preview");
        setPreview(await response.text());
      } else {
        setSettings(await apiFetch<Settings>(endpoint, { method: "PUT", body: JSON.stringify({ enabled }) }));
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (failed) return <p role="alert">{copy.error}</p>;
  if (!settings) return null;
  return (
    <section className="max-w-2xl space-y-3 rounded-xl border p-5">
      <h2 className="font-semibold">{copy.title}</h2>
      <p className="text-sm">{copy.notice}</p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={settings.enabled}
          disabled={busy || settings.locked}
          onChange={(event) => void update(event.currentTarget.checked)}
        />
        {copy.label}
      </label>
      <p role="status">{statusNote(settings, copy)}</p>
      <Button disabled={!settings.enabled || busy} onClick={() => void update()}>
        {copy.preview}
      </Button>
      {preview && <pre className="overflow-auto text-sm">{preview}</pre>}
    </section>
  );
}
