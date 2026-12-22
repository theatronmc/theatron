/** Module-owned names for exact local resources. Discovery is not a publication/runtime grant. */
export interface ExtensionResourceOption {
  key: string;
  label: string;
}
export interface ExtensionResourceCatalog {
  kind: string;
  items: ExtensionResourceOption[];
  nextCursor: string | null;
}
export interface ExtensionResourceNames {
  kind: string;
  items: ExtensionResourceOption[];
}
