// ═══════════════════════════════════════════════════════════════════════════
// Cuentas de la caja (puras, testeables). Las usan el cierre del cajero y el del dueño.
// Antes: las anuladas sumaban y el efectivo esperado no incluía el fondo ni las entradas/salidas
// → "faltan $7.000" sin faltar nada. Una venta vieja marcada fiado no cuenta como plata.
// ═══════════════════════════════════════════════════════════════════════════

export interface VentaCaja { total: number; metodo_pago: string; fiado: boolean; anulada?: boolean | null; descuento?: number | null }
export interface MovCaja { tipo: 'apertura' | 'ingreso' | 'egreso'; monto: number; fecha?: string; turno_desde?: string | null }

/** Total por forma de pago. Lo fiado va aparte (no entró plata) y lo anulado no cuenta. */
export function totalesPorMetodo(ventas: VentaCaja[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const v of ventas) {
    if (v.anulada) continue;
    const k = v.fiado ? 'fiado' : v.metodo_pago;
    m[k] = (m[k] ?? 0) + Number(v.total);
  }
  return m;
}

/** Fondo de apertura: la ÚLTIMA apertura de cada turno (corregir el fondo agrega una nueva). */
export function fondoDeApertura(movs: MovCaja[]): number {
  const ultima = new Map<string, MovCaja>();
  for (const m of movs) {
    if (m.tipo !== 'apertura') continue;
    const k = m.turno_desde ?? '';
    const prev = ultima.get(k);
    // Por la hora, no por el texto: "…Z" y "…+00:00" (del servidor y de la cola) no ordenan bien como texto.
    if (!prev || hora(m.fecha) >= hora(prev.fecha)) ultima.set(k, m);
  }
  return [...ultima.values()].reduce((s, m) => s + Number(m.monto), 0);
}

const hora = (f?: string) => { const t = f ? new Date(f).getTime() : 0; return Number.isFinite(t) ? t : 0; };

export interface Arqueo { fondo: number; ventasEfectivo: number; ingresos: number; egresos: number; esperado: number }

/** Efectivo que tendría que haber en la caja. Una venta en efectivo anulada sigue contando en su turno, porque la plata
 *  entró, y la devolución es una salida de caja (migración 19) en el turno en que se devuelve: así anular una venta de
 *  ayer no descuadra el cierre de ayer, y en el mismo turno da cero. */
export function arqueo(ventas: VentaCaja[], movs: MovCaja[], fondoManual = 0): Arqueo {
  const hayApertura = movs.some(m => m.tipo === 'apertura');
  const fondo = hayApertura ? fondoDeApertura(movs) : fondoManual;
  const ventasEfectivo = ventas.filter(v => !v.fiado && v.metodo_pago === 'efectivo').reduce((s, v) => s + Number(v.total), 0);
  const ingresos = movs.filter(m => m.tipo === 'ingreso').reduce((s, m) => s + Number(m.monto), 0);
  const egresos = movs.filter(m => m.tipo === 'egreso').reduce((s, m) => s + Number(m.monto), 0);
  return { fondo, ventasEfectivo, ingresos, egresos, esperado: fondo + ventasEfectivo + ingresos - egresos };
}

/** Principio y fin del turno que va de la hora `desde` a la hora `hasta` (la noche cruza la medianoche): el que está en
 *  curso o el último que ya empezó. A la mañana, "Tarde" es la de ayer: antes mostraba la de hoy, que siempre estaba vacía. */
export function rangoDeTurno(desde: number, hasta: number, ahora: Date): { inicio: Date; fin: Date } {
  const inicio = new Date(ahora);
  inicio.setHours(desde, 0, 0, 0);
  if (inicio > ahora) inicio.setDate(inicio.getDate() - 1);
  const fin = new Date(inicio);
  if (hasta <= desde) fin.setDate(fin.getDate() + 1);
  fin.setHours(hasta, 0, 0, 0);
  return { inicio, fin };
}

/** El día de trabajo cambia a las 5 de la mañana, no a las 12 de la noche: así el turno noche no se corta. */
const diaDeTrabajo = (t: number) => new Date(t - 5 * 60 * 60 * 1000).toDateString();
/** Desde cuándo cuenta el turno al entrar. El turno termina cuando se cierra la caja: quien sale sin cerrarla y vuelve a
 *  entrar sigue con el mismo (antes empezaba de cero y lo vendido hasta ahí no entraba en ningún cierre).
 *  Solo en el mismo día de trabajo: si no, lo cobrado anoche se juntaba con la mañana de hoy y daba un faltante falso. */
export function inicioDeTurno(abierto: number | undefined, ahora: number): number {
  return abierto && abierto <= ahora && diaDeTrabajo(abierto) === diaDeTrabajo(ahora) ? abierto : ahora;
}

/** Los números que se guardan al cerrar la caja. El fondo a mano solo vale si no se anotó la apertura. */
export function cuentaDelCierre(ventas: VentaCaja[], movs: MovCaja[], fondoManual: number, contado: number) {
  const validas = ventas.filter(v => !v.anulada);
  const a = arqueo(ventas, movs, fondoManual); // con las anuladas: ver arqueo
  return {
    ventas_cant: validas.length,
    total: validas.reduce((s, v) => s + Number(v.total), 0),
    fondo_inicial: a.fondo,
    efectivo_esperado: a.esperado,
    efectivo_contado: contado,
    diferencia: contado - a.esperado,
    metodos: totalesPorMetodo(validas),
  };
}
