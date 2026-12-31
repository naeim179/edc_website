// Use a unique final sort column on every query to keep page boundaries stable.
export async function allPages<T>(
  read: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  const size = 500;
  for (;;) {
    const { data, error } = await read(rows.length, rows.length + size - 1);
    if (error || !data) throw new Error(error?.message ?? "Missing rows");
    rows.push(...data);
    if (data.length < size) return rows;
  }
}
