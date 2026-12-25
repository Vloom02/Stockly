// ═══════════════════════════════════════════════════════════════════════════
// Tipos de la app de VENTAS (modelo FEFO).
// La venta DESCUENTA stock real de los lotes de Stockly siguiendo FEFO
// (First Expired First Out) y escribe en `movimientos` para que Stockly lo vea.
// ═══════════════════════════════════════════════════════════════════════════

// ─── Tablas de Stockly compartidas ────────────────────────────────────────────
export interface Comercio {
  id: string;
  nombre: string;
  plan: string;          // trial | activo | suspendido
  trial_hasta: string;
  creado_en?: string;
}

export interface Sucursal {
  id: string;
  comercio_id: string;
  nombre: string;
  direccion?: string;
  activa: boolean;
}

export interface Miembro {
  id: string;
  user_id: string;
  comercio_id: string;
  rol: 'dueno' | 'empleado';
  nombre: string;
}

// Catálogo COMPARTIDO — la app de ventas lee precio/nombre/código.
export interface Producto {
  id: string;
  comercio_id: string;
  nombre: string;
  codigo_barras: string;
  categoria?: string;
  precio: number;
  activo: boolean;
}

// ─── Carrito (en memoria) ──────────────────────────────────────────────────────
export interface CartItem {
  productoId: string;
  nombre: string;
  codigoBarras: string;
  precio: number;
  qty: number;
  stockDisponible: number;   // suma de lotes; informativo (se permite vender de más)
  costo?: number;            // el de la ficha al agregarlo: una venta sin internet que sube días después lleva el costo de ese día
}

// ─── Outbox (offline-first) ────────────────────────────────────────────────────
export type OutboxKind = 'venta' | 'anulacion' | 'pago_fiado' | 'cierre' | 'caja_mov';

export interface OutboxItem {
  id?: number;
  kind: OutboxKind;
  payload: unknown;
  createdAt: number;
  retries: number;
  bloqueado?: boolean;   // en cuarentena: falló mucho o error permanente. NO se borra.
  error?: string;        // último error (diagnóstico/UI)
}

// ─── Misc ─────────────────────────────────────────────────────────────────────
export interface HistoryFilters {
  metodoPago: string; cliente: string; dateFrom: string; dateTo: string;
}
