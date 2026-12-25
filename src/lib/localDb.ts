import { Producto, Lote, Sucursal, Movimiento } from '../types';
import { openDB as abrirVentasDB, idbGetAll as ventasGetAll, idbClear as ventasClear, idbPut as ventasPut } from '../ventas/lib/outbox';
import type { OutboxItem } from '../ventas/types';
import { almacenGet, almacenRemove, almacenSet } from './almacen';

/**
 * Capa de persistencia local (IndexedDB).
 * Es la FUENTE DE VERDAD local: la app siempre lee/escribe acá primero.
 * Los cambios se encolan en 'outbox' para sincronizar con Supabase después.
 */

const DB_NAME = 'stockly-offline';
const DB_VER = 1;
let db: IDBDatabase | null = null;

export type TablaSync = 'productos' | 'lotes' | 'sucursales' | 'movimientos';
// 'ajuste_stock' no es una tabla: es un cambio de stock que se aplica por DELTA
// atómico vía la RPC ajustar_stock (no como upsert que pisa cantidad).
export type OutboxTabla = TablaSync | 'ajuste_stock';
export type OperacionSync = 'insert' | 'update' | 'delete';

export interface ItemOutbox {
  id: string;              // uuid local de la operación
  tabla: OutboxTabla;
  operacion: OperacionSync;
  registroId: string;      // id del registro afectado
  payload: any;            // datos a enviar
  intentos: number;
  creadoEn: number;
  bloqueado?: boolean;     // en cuarentena: falló muchas veces o error permanente.
  ultimoError?: string;    // último error visto (para diagnóstico/UI)
}

export function abrirDB(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    if (db) { res(db); return; }
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = (e) => {
      const d = (e.target as IDBOpenDBRequest).result;
      // Tablas espejo de Supabase
      for (const t of ['productos', 'lotes', 'sucursales', 'movimientos'] as const) {
        if (!d.objectStoreNames.contains(t)) {
          d.createObjectStore(t, { keyPath: 'id' });
        }
      }
      // Cola de sincronización (outbox)
      if (!d.objectStoreNames.contains('outbox')) {
        d.createObjectStore('outbox', { keyPath: 'id' });
      }
      // Metadatos (última sincronización, etc.)
      if (!d.objectStoreNames.contains('meta')) {
        d.createObjectStore('meta', { keyPath: 'k' });
      }
    };
    r.onsuccess = (e) => {
      db = (e.target as IDBOpenDBRequest).result;
      // Android puede cerrar la base (limpieza de almacenamiento): se reabre, si no toda escritura fallaba hasta reabrir la app.
      db.onclose = () => { db = null; abrirDB().catch(() => { /* se reintenta en la próxima */ }); };
      res(db);
    };
    r.onerror = () => rej(r.error);
  });
}

function store(tabla: string, modo: IDBTransactionMode = 'readonly'): IDBObjectStore {
  if (!db) throw new Error('DB local no abierta');
  return db.transaction(tabla, modo).objectStore(tabla);
}

// ─── CRUD genérico ──────────────────────────────────────────────────────────
export function getAll<T>(tabla: string): Promise<T[]> {
  return new Promise((res, rej) => {
    const r = store(tabla).getAll();
    r.onsuccess = () => res(r.result as T[]);
    r.onerror = () => rej(r.error);
  });
}

/** Resuelve recién cuando la transacción quedó escrita. Con `onsuccess` del pedido, en un equipo sin espacio decía
 *  "guardado" y la transacción se deshacía después. */
function escribir(tabla: string, hacer: (s: IDBObjectStore) => void): Promise<void> {
  return new Promise((res, rej) => {
    const s = store(tabla, 'readwrite');
    const t = s.transaction;
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
    hacer(s);
  });
}

export const put = <T>(tabla: string, obj: T): Promise<void> => escribir(tabla, s => { s.put(obj); });

/** Varios de una vez, en una sola transacción: fila por fila, bajar 3.000 lotes tardaba 5 veces más. */
export function putVarios<T>(tabla: string, objs: T[]): Promise<void> {
  if (objs.length === 0) return Promise.resolve();
  return escribir(tabla, s => { for (const o of objs) s.put(o); });
}

export const del = (tabla: string, id: string): Promise<void> => escribir(tabla, s => { s.delete(id); });
export const clearTabla = (tabla: string): Promise<void> => escribir(tabla, s => { s.clear(); });

// ─── Outbox (cola de cambios pendientes) ────────────────────────────────────
// creadoEn ordena la cola: dos cambios en el mismo milisegundo (o con el reloj atrasado) quedaban en cualquier
// orden y al juntarlos podía ganar el viejo. Siempre crece, aunque el reloj vuelva para atrás.
let ultimoCreadoEn = 0;
export function creadoEnNuevo(): number {
  if (!ultimoCreadoEn) ultimoCreadoEn = Number(almacenGet('stockly:ultimo-creado-en', '0')) || 0;
  ultimoCreadoEn = Math.max(Date.now(), ultimoCreadoEn + 1);
  almacenSet('stockly:ultimo-creado-en', String(ultimoCreadoEn));
  return ultimoCreadoEn;
}

type NuevoItem = Omit<ItemOutbox, 'id' | 'intentos' | 'creadoEn'>;

/** Guarda (o borra, con obj null) el registro y encola su cambio en UNA transacción: si la app se
 *  cierra en el medio no queda un cambio en pantalla que nunca sube, ni uno encolado que no está.
 *  `ademas`: otras filas y cambios que van en la misma transacción (p. ej. el lote junto con su movimiento). */
export function guardarYEncolar(tabla: TablaSync, obj: object | null, item: NuevoItem,
  ademas: { filas?: [TablaSync, object][]; items?: NuevoItem[] } = {}): Promise<void> {
  return new Promise((res, rej) => {
    if (!db) { rej(new Error('DB local no abierta')); return; }
    const filas = ademas.filas ?? [];
    const t = db.transaction([...new Set<string>([tabla, ...filas.map(f => f[0]), 'outbox'])], 'readwrite');
    if (obj) t.objectStore(tabla).put(obj); else t.objectStore(tabla).delete(item.registroId);
    for (const [tb, o] of filas) t.objectStore(tb).put(o);
    for (const it of [item, ...(ademas.items ?? [])]) {
      t.objectStore('outbox').put({ ...it, id: crypto.randomUUID(), intentos: 0, creadoEn: creadoEnNuevo() });
    }
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

// Pendientes ACTIVOS (no bloqueados), en orden cronológico.
export function obtenerPendientes(): Promise<ItemOutbox[]> {
  return getAll<ItemOutbox>('outbox').then(items =>
    items.filter(i => !i.bloqueado).sort((a, b) => a.creadoEn - b.creadoEn)
  );
}

// Items en cuarentena (fallaron y esperan reintento manual). NUNCA se borran solos.
export function obtenerBloqueados(): Promise<ItemOutbox[]> {
  return getAll<ItemOutbox>('outbox').then(items => items.filter(i => i.bloqueado));
}

export function quitarDeOutbox(id: string): Promise<void> {
  return del('outbox', id);
}

export function actualizarIntentos(item: ItemOutbox, error?: string): Promise<void> {
  return put('outbox', { ...item, intentos: item.intentos + 1, ultimoError: error ?? item.ultimoError });
}

// Pone un item en cuarentena: se conserva (no se pierde el dato) pero sale de la
// cola activa hasta que el usuario reintente.
export function bloquearItem(item: ItemOutbox, error?: string): Promise<void> {
  return put('outbox', { ...item, intentos: item.intentos + 1, bloqueado: true, ultimoError: error ?? item.ultimoError });
}

// Saca de cuarentena a todos los bloqueados para reintentarlos.
export async function reintentarBloqueados(): Promise<number> {
  const items = await getAll<ItemOutbox>('outbox');
  let n = 0;
  for (const it of items) {
    if (it.bloqueado) { await put('outbox', { ...it, bloqueado: false, intentos: 0 }); n++; }
  }
  return n;
}

// ─── Meta ───────────────────────────────────────────────────────────────────
export function getMeta(k: string): Promise<string | null> {
  return new Promise((res) => {
    const r = store('meta').get(k);
    r.onsuccess = () => res(r.result?.v ?? null);
    r.onerror = () => res(null);
  });
}

export function setMeta(k: string, v: string): Promise<void> {
  return put('meta', { k, v });
}

// ─── Movimientos viejos ─────────────────────────────────────────────────────
/** Saca del equipo los movimientos de hace más de `dias` días (siguen en el servidor). Crecían sin tope, unos 300.000
 *  por año en un almacén con movimiento, y ninguna pantalla mira más de 6 meses. */
export function podarMovimientos(dias = 210): Promise<number> {
  return new Promise((res, rej) => {
    if (!db) { rej(new Error('DB local no abierta')); return; }
    const corte = new Date(Date.now() - dias * 86400000).toISOString();
    const t = db.transaction('movimientos', 'readwrite');
    let n = 0;
    const r = t.objectStore('movimientos').openCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return;
      if (String((c.value as Movimiento).fecha) < corte) { c.delete(); n++; }
      c.continue();
    };
    t.oncomplete = () => res(n);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

// ─── Reset completo (al cerrar sesión) ──────────────────────────────────────
/** Cambios guardados en el celular que todavía no llegaron al servidor (Mercadería + ventas). */
export async function contarSinSubir(): Promise<number> {
  await abrirDB();
  await abrirVentasDB();
  return (await getAll('outbox')).length + (await ventasGetAll('outbox')).length;
}

// Lo que quedó sin subir de una cuenta cuando entra otra en el mismo equipo (la sesión se cortó sola): se aparta y vuelve a
// la cola cuando esa cuenta entra de nuevo. Antes se borraba sin avisar.
const claveApartada = (comercioId: string) => `stockly:cola-apartada:${comercioId}`;

/** Dice si quedó a salvo: si no (sin espacio), la cola no se borra. */
export async function apartarColas(comercioId: string): Promise<boolean> {
  const mercaderia = await getAll<ItemOutbox>('outbox');
  await abrirVentasDB();
  const ventas = await ventasGetAll<OutboxItem>('outbox');
  return mercaderia.length + ventas.length === 0 || almacenSet(claveApartada(comercioId), JSON.stringify({ mercaderia, ventas }));
}

export async function reponerColas(comercioId: string): Promise<void> {
  const g = almacenGet(claveApartada(comercioId));
  if (!g) return;
  const { mercaderia, ventas } = JSON.parse(g) as { mercaderia: ItemOutbox[]; ventas: OutboxItem[] };
  await putVarios('outbox', mercaderia);
  await abrirVentasDB();
  for (const v of ventas) await ventasPut('outbox', v);
  almacenRemove(claveApartada(comercioId));
}

export async function limpiarTodoLocal(dejarColas = false): Promise<void> {
  await abrirDB();
  await abrirVentasDB();
  await Promise.all([
    clearTabla('productos'),
    clearTabla('lotes'),
    clearTabla('sucursales'),
    clearTabla('movimientos'),
    ...(dejarColas ? [] : [clearTabla('outbox'), ventasClear('outbox')]),
    clearTabla('meta'),
    // Vender: catálogo, ventas sin subir, turno abierto y claves sin internet (PIN, cajeros).
    ...['productos', 'lotes', 'ventas', 'deudas', 'settings'].map(s => ventasClear(s)),
  ]);
}

// Helpers tipados de carga
export const cargarProductos = () => getAll<Producto>('productos');
export const cargarLotes = () => getAll<Lote>('lotes');
export const cargarSucursales = () => getAll<Sucursal>('sucursales');
export const cargarMovimientos = () => getAll<Movimiento>('movimientos');
