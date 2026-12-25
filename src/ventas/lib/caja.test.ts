import { describe, it, expect } from 'vitest';
import { totalesPorMetodo, fondoDeApertura, arqueo, cuentaDelCierre, inicioDeTurno, rangoDeTurno } from './caja';

const v = (total: number, metodo_pago = 'efectivo', fiado = false, anulada = false) => ({ total, metodo_pago, fiado, anulada });

describe('caja', () => {
  it('lo fiado va aparte y lo anulado no suma', () => {
    expect(totalesPorMetodo([v(1000), v(5000, 'efectivo', true), v(2000, 'efectivo', false, true), v(300, 'qr')]))
      .toEqual({ efectivo: 1000, fiado: 5000, qr: 300 });
  });

  it('si se corrigió el fondo, vale la última apertura de cada turno', () => {
    expect(fondoDeApertura([
      { tipo: 'apertura', monto: 0, fecha: '2026-10-29T10:00:00Z', turno_desde: 'a' },
      { tipo: 'apertura', monto: 5000, fecha: '2026-10-29T10:05:00Z', turno_desde: 'a' },
      { tipo: 'apertura', monto: 2000, fecha: '2026-10-29T15:00:00Z', turno_desde: 'b' },
    ])).toBe(7000);
  });

  it('esperado = fondo + ventas en efectivo + entradas − salidas', () => {
    const r = arqueo(
      [v(1000), v(5000, 'efectivo', true)],
      [{ tipo: 'apertura', monto: 3000 }, { tipo: 'ingreso', monto: 500 }, { tipo: 'egreso', monto: 800 }],
    );
    expect(r.esperado).toBe(3000 + 1000 + 500 - 800);
  });

  it('una venta en efectivo anulada: en el mismo turno da cero; de otro día, solo la salida', () => {
    const devolucion = { tipo: 'egreso' as const, monto: 2000 };
    expect(arqueo([v(2000, 'efectivo', false, true)], [devolucion]).esperado).toBe(0);
    expect(arqueo([], [devolucion], 5000).esperado).toBe(3000);
    expect(arqueo([v(2000, 'qr', false, true)], []).esperado).toBe(0);
  });

  it('salir sin cerrar la caja y volver a entrar sigue el mismo turno; al otro día empieza uno nuevo', () => {
    const h = 3600_000, ahora = new Date(2026, 11, 25, 9).getTime();
    expect(inicioDeTurno(undefined, ahora)).toBe(ahora);
    expect(inicioDeTurno(ahora - 3 * h, ahora)).toBe(ahora - 3 * h);
    expect(inicioDeTurno(ahora - 24 * h, ahora)).toBe(ahora);
    expect(inicioDeTurno(ahora + h, ahora)).toBe(ahora); // reloj atrasado
    expect(inicioDeTurno(ahora - 19 * h, ahora)).toBe(ahora); // ayer a la tarde: es otro turno
    expect(inicioDeTurno(ahora - 12 * h, ahora)).toBe(ahora); // el último cliente de anoche, a las 21
    expect(inicioDeTurno(ahora - 11 * h, ahora - 7 * h)).toBe(ahora - 11 * h); // turno noche: de las 22 a las 2
    expect(inicioDeTurno(ahora - 2 * h, ahora + 13 * h)).toBe(ahora - 2 * h); // todo el día de corrido
  });

  it('lo que se guarda al cerrar: el fondo anotado manda sobre el escrito a mano y lo anulado no es venta', () => {
    const ventas = [v(1000), v(300, 'qr'), v(2000, 'efectivo', false, true)];
    const devolucion = { tipo: 'egreso' as const, monto: 2000 };
    expect(cuentaDelCierre(ventas, [{ tipo: 'apertura', monto: 500 }, devolucion], 9999, 1400)).toEqual({
      ventas_cant: 2, total: 1300, fondo_inicial: 500, efectivo_esperado: 1500, efectivo_contado: 1400, diferencia: -100,
      metodos: { efectivo: 1000, qr: 300 },
    });
    expect(cuentaDelCierre([v(1000)], [], 500, 1500).diferencia).toBe(0);
  });

  it('sin apertura registrada usa el fondo declarado a mano', () => {
    expect(arqueo([v(100)], [], 2000).esperado).toBe(2100);
  });

  it('el turno que se muestra es el que está en curso o el último que empezó', () => {
    const d = (dia: number, h: number, m = 0) => new Date(2026, 11, dia, h, m);
    const r = (desde: number, hasta: number, ahora: Date) => { const x = rangoDeTurno(desde, hasta, ahora); return [x.inicio, x.fin]; };
    expect(r(14, 22, d(25, 15))).toEqual([d(25, 14), d(25, 22)]);
    expect(r(14, 22, d(25, 9))).toEqual([d(24, 14), d(24, 22)]);
    expect(r(22, 6, d(25, 23))).toEqual([d(25, 22), d(26, 6)]);
    expect(r(22, 6, d(25, 3))).toEqual([d(24, 22), d(25, 6)]);
    expect(r(22, 6, d(25, 10))).toEqual([d(24, 22), d(25, 6)]);
    expect(r(6, 14, d(25, 3))).toEqual([d(24, 6), d(24, 14)]);
  });
});
