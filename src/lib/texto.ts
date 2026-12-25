/** Para comparar al buscar: sin mayúsculas ni tildes ("azucar" encuentra "Azúcar", "cana" encuentra "Caña"). */
export const paraBuscar = (s: string | null | undefined): string =>
  (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Texto dentro de una hoja HTML para imprimir. */
export const escaparHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
