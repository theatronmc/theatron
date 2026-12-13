export type InstallationLinkView =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; token: string };

export function installationLinkView(input: {
  loading: boolean;
  token: string | null;
  error: string | null;
}): InstallationLinkView {
  if (input.token) return { state: "ready", token: input.token };
  if (input.error) return { state: "error", message: input.error };
  return { state: "loading" };
}
