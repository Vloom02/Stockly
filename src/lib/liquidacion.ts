// ═══════════════════════════════════════════════════════════════════════════
// Liquidación automática FEFO: sugiere un descuento para vender productos antes
// de que venzan (convierte pérdida por vencimiento en venta). Lógica PURA.
// ═══════════════════════════════════════════════════════════════════════════
import { NivelAlerta } from '../types';

/** Descuento sugerido (%) por nivel de alerta. Configurable por comercio. */
export interface DescuentoConfig {
  critico: number; // ≤7 días → liquidar fuerte
  urgente: number; // ≤30 días → descuento medio
  aviso: number;   // ventana de aviso → descuento leve
}

export const DESCUENTO_DEFAULT: DescuentoConfig = { critico: 40, urgente: 20, aviso: 10 };

/**
 * Descuento sugerido (0–100) según el nivel de alerta del lote.
 * - vencido → 0 (no se liquida lo vencido; va a retiro/baja).
 * - ok      → 0 (todavía no hace falta rematar).
 */
export function sugerirDescuentoPorNivel(
  nivel: NivelAlerta,
  config: DescuentoConfig = DESCUENTO_DEFAULT,
): number {
  switch (nivel) {
    case 'critico': return clampPct(config.critico);
    case 'urgente': return clampPct(config.urgente);
    case 'aviso':   return clampPct(config.aviso);
    case 'vencido':
    case 'ok':
    default:        return 0;
  }
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

/**
 * Precio liquidado aplicando un % de descuento.
 * Redondea a múltiplo de `redondeo` (default 10) para precios "lindos" de góndola.
 * Nunca devuelve menos de 0.
 */
export function precioLiquidacion(precio: number, pct: number, redondeo = 10): number {
  if (precio <= 0) return 0;
  const bruto = precio * (1 - clampPct(pct) / 100);
  // Los precios chicos no se redondean a $10: uno de $4 salía "Liquidar $0". Lo rebajado nunca queda gratis.
  const paso = precio >= redondeo * 10 ? redondeo : 1;
  const final = Math.round(bruto / paso) * paso;
  return clampPct(pct) < 100 ? Math.min(precio, Math.max(1, final)) : 0;
}

export interface SugerenciaLiquidacion {
  aplicar: boolean;      // ¿conviene liquidar?
  pct: number;           // % de descuento sugerido
  precioOriginal: number;
  precioFinal: number;   // precio ya con descuento y redondeado
  ahorroCliente: number; // cuánto se ahorra el cliente (precio - final)
}

/** Sugerencia completa de liquidación para un lote dado su nivel y precio. */
export function sugerirLiquidacion(
  nivel: NivelAlerta,
  precio: number,
  config: DescuentoConfig = DESCUENTO_DEFAULT,
  redondeo = 10,
): SugerenciaLiquidacion {
  const pct = sugerirDescuentoPorNivel(nivel, config);
  const precioFinal = pct > 0 ? precioLiquidacion(precio, pct, redondeo) : precio;
  return {
    aplicar: pct > 0 && precio > 0,
    pct,
    precioOriginal: precio,
    precioFinal,
    ahorroCliente: Math.max(0, precio - precioFinal),
  };
}

/** Precio que mantiene la misma ganancia en porcentaje cuando cambia el costo, redondeado a $10 para arriba.
 *  null si no hay costo o precio anterior para comparar, o si el costo no cambió. */
export function precioConMismaGanancia(costoAntes: number | null | undefined, precioAntes: number, costoNuevo: number): number | null {
  if (!costoAntes || costoAntes <= 0 || !precioAntes || costoNuevo <= 0 || costoNuevo === costoAntes) return null;
  // A centavos antes de redondear: los decimales de la cuenta (1100,0000000002) subían el precio $10 de más.
  return Math.ceil(Math.round(costoNuevo * precioAntes / costoAntes * 100) / 100 / 10) * 10;
}
