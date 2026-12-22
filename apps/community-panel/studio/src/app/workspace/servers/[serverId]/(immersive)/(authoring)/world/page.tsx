import { WorldMapScreen } from "@/features/studio-world/public";

export default async function AdminServerWorldPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ world?: string | string[] }>;
}>) {
  const value = (await searchParams).world;
  const initialWorldKey = typeof value === "string" && value.length <= 160 ? value : null;
  return <WorldMapScreen initialWorldKey={initialWorldKey} />;
}
