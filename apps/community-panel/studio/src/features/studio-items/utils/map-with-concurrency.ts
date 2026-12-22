export async function mapWithConcurrency<T>(values: T[], limit: number, work: (value: T) => Promise<unknown>) {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, async () => {
      while (cursor < values.length) await work(values[cursor++]!);
    }),
  );
}
