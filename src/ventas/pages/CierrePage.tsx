// ═══════════════════════════════════════════════════════════════════════════
// Cierre de Caja por TURNOS de 8 horas:
//   Turno 1 (Mañana): 06:00 → 14:00
//   Turno 2 (Tarde):  14:00 → 22:00
//   Turno 3 (Noche):  22:00 → 06:00 del día siguiente (cruza medianoche)
// Muestra el turno actual por defecto, con botones para ver los otros dos.
// El arqueo de efectivo es POR TURNO. Solo lectura sobre ventas_ventas.
// ═══════════════════════════════════════════════════════════════════════════
import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { IonContent, IonToast } from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useVentas } from '../context/VentasContext';
import { useOwner } from '../context/OwnerContext';
import { openDB, getLocalSetting, setLocalSetting } from '../lib/outbox';
import { formatMoney } from '../context/VentasContext';
import { Card, StatCard, SectionTitle, EmptyState, Opciones, Skeleton } from '../components/ui';
import { BanknotesIcon, ArrowPathIcon, LockClosedIcon } from '../components/ui/icons';
import PinPad from '../components/PinPad';

import { parseMonto } from '../../lib/numeros';
import { totalesPorMetodo, arqueo, rangoDeTurno, MovCaja } from '../lib/caja';
import { todas } from '../../lib/todas';
import { fechaLocalISO, hora24 } from '../../lib/vencimientos';
import { useAlVolver } from '../../lib/useAlVolver';
import BotonVolver from '../components/BotonVolver';
import { ClockIcon as IcoClockIcon } from '@heroicons/react/24/outline';
interface VentaRow { id: string; total: number; metodo_pago: string; fecha: string; fiado: boolean; anulada?: boolean; }
interface CierreRow { id: string; cajero_nombre: string; hasta: string; total: number; diferencia: number; efectivo_contado: number; }
type TurnoId = 'manana' | 'tarde' | 'noche';
interface Turno { id: TurnoId; nombre: string; startHour: number; endHour: number; }

// Horarios de turno CONFIGURABLES (hora de inicio de cada uno; el fin es el
// inicio del siguiente, y la noche termina donde arranca la mañana del otro día).
interface HorasTurnos { manana: number; tarde: number; noche: number; }
const HORAS_DEFAULT: HorasTurnos = { manana: 6, tarde: 14, noche: 22 };

function armarTurnos(h: HorasTurnos): Turno[] {
  return [
    { id: 'manana', nombre: 'Mañana', startHour: h.manana, endHour: h.tarde },
    { id: 'tarde',  nombre: 'Tarde',  startHour: h.tarde,  endHour: h.noche },
    { id: 'noche',  nombre: 'Noche',  startHour: h.noche,  endHour: h.manana },
  ];
}

function turnoActual(ahora: Date, hs: HorasTurnos = HORAS_DEFAULT): TurnoId {
  const h = ahora.getHours();
  if (h >= hs.manana && h < hs.tarde) return 'manana';
  if (h >= hs.tarde && h < hs.noche) return 'tarde';
  return 'noche';
}

const metodoLabel = (k: string) =>
  ({ efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', qr: 'QR' } as Record<string, string>)[k] ?? k;

const CierrePage: React.FC = () => {
  const { comercio, sucursalActiva } = useAuth();
  const { state: { outboxLen: cola } } = useVentas();
  const { setPin, tryUnlock } = useOwner();
  const history = useHistory();
  const [ventas, setVentas]   = useState<VentaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [efectivoContado, setEfectivoContado] = useState('');
  const [selTurno, setSelTurno] = useState<TurnoId>(() => turnoActual(new Date()));
  // Para cambiar la clave primero se pide la de ahora: con la pantalla abierta, cualquiera podía poner otra.
  const [cambioClave, setCambioClave] = useState<'' | 'actual' | 'nueva'>('');
  const [pinToast, setPinToast] = useState(false);
  const [horas, setHoras] = useState<HorasTurnos>(HORAS_DEFAULT);
  const [editHoras, setEditHoras] = useState(false);

  // Cargar los horarios elegidos por el usuario (persisten en este dispositivo).
  useEffect(() => {
    (async () => {
      try {
        await openDB();
        const guardado = await getLocalSetting('horas-turnos');
        if (guardado) {
          const h = JSON.parse(guardado) as HorasTurnos;
          if (h.manana < h.tarde && h.tarde < h.noche) {
            setHoras(h);
            setSelTurno(turnoActual(new Date(), h));
          }
        }
      } catch { /* defaults */ }
    })();
  }, []);

  const guardarHoras = (h: HorasTurnos) => {
    setHoras(h);
    setAhora(new Date());
    setSelTurno(turnoActual(new Date(), h));
    openDB().then(() => setLocalSetting('horas-turnos', JSON.stringify(h))).catch(() => {});
  };

  const TURNOS = useMemo(() => armarTurnos(horas), [horas]);
  const turno = TURNOS.find(t => t.id === selTurno)!;
  // La hora con la que se armó la pantalla: se renueva al volver o al actualizar (la pantalla queda viva de un día al otro).
  const [ahora, setAhora] = useState(() => new Date());
  useAlVolver(() => setAhora(new Date()));
  const { inicio, fin } = useMemo(() => rangoDeTurno(turno.startHour, turno.endHour, ahora), [turno, ahora]);

  const [movs, setMovs] = useState<MovCaja[]>([]);
  const [cierres, setCierres] = useState<CierreRow[]>([]);
  const [sinInternet, setSinInternet] = useState(false);

  const load = useCallback(async () => {
    if (!comercio) { setLoading(false); return; }
    setLoading(true);
    const desdeIso = inicio.toISOString(), hastaIso = fin.toISOString();
    // De a 1.000: un turno cargado se pasaba y el total quedaba corto sin avisar.
    const pedirVentas = todas<VentaRow>((a, b) => {
      let q = supabase
        .from('ventas_ventas').select('id, total, metodo_pago, fecha, fiado, anulada')
        .eq('comercio_id', comercio.id)
        .gte('fecha', desdeIso).lt('fecha', hastaIso);
      if (sucursalActiva) q = q.eq('sucursal_id', sucursalActiva.id);
      return q.order('fecha', { ascending: false }).order('id').range(a, b);
    }).catch(() => null);
    let qm = supabase.from('ventas_caja_mov').select('tipo, monto, fecha, turno_desde')
      .eq('comercio_id', comercio.id).gte('fecha', desdeIso).lt('fecha', hastaIso);
    if (sucursalActiva) qm = qm.eq('sucursal_id', sucursalActiva.id);
    // Los cierres de los cajeros (cada uno lo registra al cerrar su turno) van en la misma tanda: antes se pedían
    // aparte, dos veces al entrar (una al abrir y otra cuando llegaban las ventas).
    const [rv, rm, rc] = await Promise.all([
      pedirVentas,
      qm,
      supabase.from('ventas_cierres').select('id, cajero_nombre, hasta, total, diferencia, efectivo_contado')
        .eq('comercio_id', comercio.id).order('hasta', { ascending: false }).limit(10),
    ]);
    // Sin internet se deja lo que ya se veía y se avisa (antes decía "Sin ventas").
    setSinInternet(!!(!rv || rm.error));
    if (rv) setVentas(rv);
    if (!rm.error) setMovs((rm.data ?? []) as MovCaja[]);
    if (!rc.error) setCierres((rc.data ?? []) as CierreRow[]);
    setLoading(false);
  }, [comercio, sucursalActiva, inicio, fin]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setEfectivoContado(''); }, [selTurno]);

  // Las anuladas no son ventas, pero la plata entró: el arqueo las cuenta (ver lib/caja.ts).
  const validas    = useMemo(() => ventas.filter(v => !v.anulada), [ventas]);
  const total      = useMemo(() => validas.reduce((s, v) => s + v.total, 0), [validas]);
  const cantidad   = validas.length;
  const ticketProm = cantidad > 0 ? total / cantidad : 0;

  // El esperado suma fondo y entradas/salidas.
  const porMetodo = useMemo(() => totalesPorMetodo(validas), [validas]);
  const caja = useMemo(() => arqueo(ventas, movs), [ventas, movs]);
  const totalEfectivo = caja.esperado;

  const contado = parseMonto(efectivoContado) || 0;
  const diferencia = efectivoContado === '' ? null : contado - totalEfectivo;

  const esTurnoActual = selTurno === turnoActual(ahora, horas);
  const esDeAyer = !esTurnoActual && fechaLocalISO(inicio) !== fechaLocalISO(ahora);

  return (
    <IonContent style={{ '--background': 'var(--bg)' } as React.CSSProperties}>
      <div style={{ padding: 'var(--space-4)', maxWidth: 520, margin: '0 auto', paddingBottom: 'calc(96px + var(--sab,env(safe-area-inset-bottom)))' }}>
        <BotonVolver titulo="Cerrar la caja" accion={
          <button type="button" onClick={() => setAhora(new Date())} aria-label="Actualizar datos" className="pressable" style={{ background: 'var(--surface-2)', border: 'none', boxShadow: 'var(--shadow-sm)', borderRadius: 'var(--radius-full)', width: 48, height: 48, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ArrowPathIcon size={22} color="var(--text-2)" />
          </button>
        } />
        <p style={{ fontSize: 16, color: 'var(--text-2)', marginBottom: 12 }}>
          {sucursalActiva ? `${sucursalActiva.nombre} · ` : ''}Turno {turno.nombre.toLowerCase()}{esDeAyer ? ' de ayer' : ''} ({hora24(inicio)} a {hora24(fin)})
          {esTurnoActual && <span style={{ color: 'var(--color-primary-dark)', fontWeight: 600 }}> · en curso</span>}
        </p>

        <div style={{ marginBottom: 14 }}>
          <Opciones etiqueta="Turno" columnas={3} valor={selTurno} onChange={v => { setAhora(new Date()); setSelTurno(v as TurnoId); }}
            opciones={TURNOS.map(t => ({ valor: t.id, etiqueta: t.nombre }))} />
        </div>

        {/* Horarios configurables */}
        <div style={{ marginBottom: 14 }}>
          <button type="button" onClick={() => setEditHoras(!editHoras)}
            style={{ background: 'none', border: 'none', fontSize: 16, color: 'var(--marca-texto)', cursor: 'pointer', fontFamily: 'inherit', padding: 0, fontWeight: 700, minHeight: 44, display: 'flex', alignItems: 'center', gap: 6 }}>
            <IcoClockIcon width={20} height={20} /> {editHoras ? 'Cerrar editor de horarios' : 'Editar horarios de turno'}
          </button>
          {editHoras && (
            <Card style={{ marginTop: 8, padding: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
                {([['manana', 'Mañana'], ['tarde', 'Tarde'], ['noche', 'Noche']] as [keyof HorasTurnos, string][]).map(([k, lbl]) => (
                  <div key={k}>
                    <label style={{ fontSize: 16, color: 'var(--text-2)', display: 'block', marginBottom: 4 }}>{lbl} desde</label>
                    <select
                      value={horas[k]}
                      aria-label={`Hora de inicio de ${lbl}`}
                      onChange={e => {
                        const v = parseInt(e.target.value, 10);
                        const next = { ...horas, [k]: v };
                        if (next.manana < next.tarde && next.tarde < next.noche) guardarHoras(next);
                      }}
                      style={{ width: '100%', padding: 8, fontSize: 16, fontFamily: 'var(--font-mono)', background: 'var(--surface)', color: 'var(--text)', boxShadow: 'var(--shadow-sm)', borderRadius: 'var(--radius-sm)' }}>
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              <p style={{ fontSize: 16, color: 'var(--text-3)', margin: '10px 0 0', lineHeight: 1.5 }}>
                La noche termina donde arranca la mañana del día siguiente. Los horarios deben ir en orden (mañana &lt; tarde &lt; noche); si una opción no se guarda, ajustá primero los otros turnos.
              </p>
            </Card>
          )}
        </div>

        {/* Lo que está en la cola de este equipo todavía no cuenta: arquear así da "Sobran" sin sobrar nada. */}
        {!loading && (sinInternet || cola > 0) && (
          <p role="alert" style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-danger-dark)', background: 'var(--color-danger-bg)', borderRadius: 'var(--radius)', padding: 12, margin: '0 0 12px' }}>
            {cola > 0
              ? `Hay ${cola} ${cola === 1 ? 'cambio' : 'cambios'} de este equipo sin subir: todavía no ${cola === 1 ? 'cuenta' : 'cuentan'} acá. Esperá que ${cola === 1 ? 'suba' : 'suban'} antes de contar la caja.`
              : 'Sin internet: estos números pueden estar incompletos.'}
          </p>
        )}
        {loading ? (
          <><Skeleton height={70} style={{ marginBottom: 8 }} /><Skeleton height={140} style={{ marginBottom: 8 }} /><Skeleton height={120} /></>
        ) : ventas.length === 0 && movs.length === 0 ? (
          sinInternet
            ? <EmptyState icon={<BanknotesIcon size={44} color="var(--text-3)" />} title="Sin internet" description="Las ventas del turno se ven cuando vuelva la señal. No se borró nada." />
            : <EmptyState icon={<BanknotesIcon size={44} color="var(--text-3)" />} title={`Sin ventas en el turno ${turno.nombre.toLowerCase()}`} description="Cuando haya ventas en este turno, vas a ver el cierre acá." />
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginBottom: 14 }}>
              <StatCard label="Ventas" value={cantidad} />
              <StatCard label="Total" value={<span style={{ fontFamily: 'var(--font-mono)', fontSize: 16 }}>{formatMoney(total)}</span>} color="var(--color-primary-dark)" />
              <StatCard label="Promedio" value={<span style={{ fontFamily: 'var(--font-mono)', fontSize: 16 }}>{formatMoney(ticketProm)}</span>} />
            </div>

            <Card style={{ marginBottom: 14 }}>
              <SectionTitle>Ingresos por método</SectionTitle>
              {Object.entries(porMetodo).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                  <span style={{ fontSize: 16 }}>{k === 'fiado' ? 'Fiado (no cobrado)' : metodoLabel(k)}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{formatMoney(v)}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, marginTop: 4, borderTop: '2px solid var(--border)' }}>
                <span style={{ fontSize: 16, fontWeight: 800 }}>Total</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 800, fontSize: 17, color: 'var(--color-primary-dark)' }}>{formatMoney(total)}</span>
              </div>
            </Card>

            <Card>
              <SectionTitle>Contar el efectivo · turno {turno.nombre.toLowerCase()}</SectionTitle>
              <p style={{ fontSize: 16, color: 'var(--text-2)', marginBottom: 10 }}>
                Contá el efectivo en la caja al cerrar este turno y anotalo para verificar que cuadre.
              </p>
              {([
                ['Fondo de apertura', caja.fondo], ['Entró por ventas en efectivo', caja.ventasEfectivo],
                ['Entradas de plata', caja.ingresos], ['Salidas de plata', -caja.egresos],
              ] as [string, number][]).filter(([, n]) => n !== 0).map(([k, n]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 16, marginBottom: 4 }}>
                  <span style={{ color: 'var(--text-2)' }}>{k}</span>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>{n < 0 ? '−' : ''}{formatMoney(Math.abs(n))}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '6px 0 10px', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                <span style={{ fontSize: 16, color: 'var(--text-2)', fontWeight: 600 }}>Efectivo esperado</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>{formatMoney(totalEfectivo)}</span>
              </div>
              <label htmlFor="efectivo-contado" style={{ fontSize: 16, color: 'var(--text-2)', display: 'block', marginBottom: 4 }}>Efectivo contado en caja</label>
              <input id="efectivo-contado" className="campo" type="text" inputMode="decimal" value={efectivoContado} onChange={e => setEfectivoContado(e.target.value)}
                placeholder="Ej: 25.000"
                style={{ width: '100%', padding: 12, fontSize: 18, textAlign: 'center', fontFamily: 'var(--font-mono)', color: 'var(--text)', borderRadius: 'var(--radius)', outline: 'none' }} />

              {diferencia !== null && (
                <div style={{
                  marginTop: 12, padding: '12px 14px', borderRadius: 'var(--radius)',
                  background: Math.abs(diferencia) < 0.01 ? 'var(--color-primary-bg)' : diferencia > 0 ? 'var(--color-info-bg)' : 'var(--color-danger-bg)',
                  border: `1px solid ${Math.abs(diferencia) < 0.01 ? 'var(--color-primary-border)' : diferencia > 0 ? 'var(--color-info-border)' : 'var(--color-danger-border)'}`,
                  textAlign: 'center',
                }}>
                  {Math.abs(diferencia) < 0.01 ? (
                    <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-primary-dark)' }}>La caja cuadra perfecto</span>
                  ) : diferencia > 0 ? (
                    <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-info-dark)' }}>Sobran {formatMoney(diferencia)} en caja</span>
                  ) : (
                    <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--color-danger-dark)' }}>Faltan {formatMoney(Math.abs(diferencia))} en caja</span>
                  )}
                </div>
              )}
            </Card>
          </>
        )}

        {/* Cierres de caja de los cajeros */}
        {cierres.length > 0 && (
          <Card style={{ marginTop: 14 }}>
            <SectionTitle>Cierres de cajeros</SectionTitle>
            {cierres.map((c, i) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 0', borderBottom: i < cierres.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 600 }}>{c.cajero_nombre || '—'}</div>
                  <div style={{ fontSize: 16, color: 'var(--text-3)' }}>{new Date(c.hasta).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' })} {hora24(new Date(c.hasta))} · {formatMoney(c.total)}</div>
                </div>
                <span style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-mono)',
                  color: Math.abs(c.diferencia) < 0.01 ? 'var(--color-primary-dark)' : c.diferencia < 0 ? 'var(--color-danger)' : 'var(--color-info-dark)' }}>
                  {Math.abs(c.diferencia) < 0.01 ? 'cuadra' : (c.diferencia > 0 ? '+' : '') + formatMoney(c.diferencia)}
                </span>
              </div>
            ))}
          </Card>
        )}

        {/* Seguridad: cambiar el PIN de dueño (la pestaña ya exige modo dueño) */}
        <Card style={{ marginTop: 14 }}>
          <SectionTitle>Seguridad</SectionTitle>
          <button
            type="button"
            onClick={() => setCambioClave('actual')}
            className="pressable"
            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '11px', minHeight: 48, border: 'none', boxShadow: 'var(--shadow-sm)', borderRadius: 'var(--radius)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 16, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
            <LockClosedIcon size={16} color="var(--marca-texto)" /> Cambiar clave de dueño
          </button>
          <button
            type="button"
            onClick={() => history.push('/ventas/cajeros')}
            className="pressable"
            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '11px', minHeight: 48, marginTop: 8, border: 'none', boxShadow: 'var(--shadow-sm)', borderRadius: 'var(--radius)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 16, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
            Empleados
          </button>
          <p style={{ fontSize: 16, color: 'var(--text-3)', marginTop: 8, textAlign: 'center' }}>
            La clave de dueño cuida la caja y las ventas anteriores. Cada empleado entra tocando su nombre y poniendo su clave.
          </p>
        </Card>
      </div>

      {cambioClave === 'actual' && (
        <PinPad key="actual" mode="unlock" titulo="Primero, la clave de ahora" subtitulo="Después vas a poder poner la nueva"
          onSuccess={async (pin) => { const ok = await tryUnlock(pin); if (ok) setCambioClave('nueva'); return ok; }}
          onCancel={() => setCambioClave('')} />
      )}
      {cambioClave === 'nueva' && (
        <PinPad
          key="nueva"
          mode="create"
          minimo={6}
          titulo="Nueva clave de dueño"
          onSuccess={async (pin) => {
            const ok = await setPin(pin);
            if (ok) { setCambioClave(''); setPinToast(true); }
            return ok;
          }}
          onCancel={() => setCambioClave('')}
        />
      )}
      <IonToast isOpen={pinToast} onDidDismiss={() => setPinToast(false)} message="Clave actualizada" duration={4500} position="top" color="success" />
    </IonContent>
  );
};

export default CierrePage;
