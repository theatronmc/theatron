export async function mapWithConcurrency<T>(values: T[], limit: number, work: (value: T) => Promise<unknown>) {
  const queue = values.values();
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, async () => {
      for (let next = queue.next(); !next.done; next = queue.next()) await work(next.value);
    }),
  );
}
