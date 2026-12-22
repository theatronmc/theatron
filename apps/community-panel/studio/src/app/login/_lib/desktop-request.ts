export type DesktopRequest = {
  redirectUri: string;
  state: string;
  codeChallenge: string;
};

export function desktopRequest(query: URLSearchParams): DesktopRequest | null {
  const read = (key: string) => {
    const values = query.getAll("desktop_" + key);
    return values.length === 1 ? (values[0] ?? "") : "";
  };
  const redirectUri = read("redirect_uri");
  const codeChallenge = read("code_challenge");
  const state = read("state");
  if (
    !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/oauth\/callback$/.test(redirectUri) ||
    !URL.canParse(redirectUri) ||
    !/^[\w-]{43}$/.test(codeChallenge) ||
    !/^[\w-]{32,128}$/.test(state)
  )
    return null;
  return { redirectUri, codeChallenge, state };
}
