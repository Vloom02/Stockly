/** PostgREST devuelve de a 1.000 filas: se pide en páginas hasta traer todo. */
export async function todas<T>(pedir: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  const vistos = new Set<unknown>(); // una venta que entra entre dos páginas corre las filas y repetía una (se sumaba dos veces)
  for (let i = 0; ; i += 1000) {
    const { data, error } = await pedir(i, i + 999);
    if (error) throw error;
    const filas = (data ?? []) as T[];
    for (const f of filas) {
      const id = (f as { id?: unknown }).id;
      if (id !== undefined && vistos.has(id)) continue;
      vistos.add(id);
      out.push(f);
    }
    if (filas.length < 1000) return out;
  }
}
