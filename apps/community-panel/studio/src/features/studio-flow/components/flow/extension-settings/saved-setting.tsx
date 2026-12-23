const PREVIEW_LENGTH = 1024;

export function SavedSetting({ path, value, reason }: Readonly<{ path: string; value: unknown; reason: string }>) {
  const saved = JSON.stringify(value, null, 2) as string | undefined;
  return (
    <div data-slot="saved-setting" className="min-w-0 space-y-1">
      <p className="text-sm break-all">{path}</p>
      <p className="text-muted-foreground text-xs">{reason}</p>
      {saved === undefined ? null : (
        <pre className="max-h-36 overflow-auto text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
          {saved.length > PREVIEW_LENGTH ? `${saved.slice(0, PREVIEW_LENGTH)}…` : saved}
        </pre>
      )}
    </div>
  );
}
