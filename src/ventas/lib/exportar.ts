// ═══════════════════════════════════════════════════════════════════════════
// Exportar ventas a CSV (planilla Excel/Sheets es-AR) + guardado de archivo.
// ═══════════════════════════════════════════════════════════════════════════
import { hora24 } from '../../lib/vencimientos';
import { guardarYCompartir, ResultadoArchivo } from '../../lib/archivos';
import { celda } from '../../lib/exportar';

export interface VentaExport {
  fecha: string;        // ISO
  total: number;
  metodo_pago: string;
  cliente: string;
  fiado?: boolean;
  usuario?: string;
  descuento?: number;
}

export const METODOS: Record<string, string> = {
  efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', qr: 'QR',
};

export function ventasACSV(ventas: VentaExport[]): string {
  const header = ['Fecha', 'Hora', 'Usuario', 'Cliente', 'Método', 'Descuento', 'Total'];
  const rows = ventas
    .slice()
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .map(v => {
      const d = new Date(v.fecha);
      return [
        d.toLocaleDateString('es-AR'),
        hora24(d),
        v.usuario ?? '',
        v.cliente ?? '',
        v.fiado ? 'Fiado' : METODOS[v.metodo_pago] ?? v.metodo_pago,
        v.descuento ?? 0,
        v.total,
      ];
    });
  // BOM + sep=; para Excel en español.
  return '﻿' + 'sep=;\n' + [header, ...rows].map(r => r.map(celda).join(';')).join('\n');
}

/** Guarda el CSV (caché + Compartir en Android, descarga en web). */
export function guardarCSV(nombre: string, contenido: string): Promise<ResultadoArchivo> {
  return guardarYCompartir(nombre, contenido, 'text/csv');
}
