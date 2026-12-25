// ═══════════════════════════════════════════════════════════════════════════
// Cerrar el día (solo el dueño): todo el día en una pantalla. Lo vendido por forma de pago,
// el cierre de cada empleado con su diferencia, lo que vence mañana y qué pedir.
// Solo lee: los cierres de caja los sigue haciendo cada empleado al terminar su turno.
// ═══════════════════════════════════════════════════════════════════════════
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { IonContent, IonToast } from '@ionic/react';
import { useAlVolver } from '../../lib/useAlVolver';
import { todas } from '../../lib/todas';
import { useHistory } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { formatMoney, useVentas } from '../context/VentasContext';
import { Card } from '../components/ui';
import Button from '../../components/ui/Button';
import BotonVolver from '../components/BotonVolver';
import { totalesPorMetodo, VentaCaja } from '../lib/caja';
import { fechaLocalISO, sumarFecha } from '../../lib/vencimientos';
import { compartirTexto } from '../../lib/compartir';

interface Cierre { cajero_nombre: string | null; total: number; diferencia: number | null }
const NOMBRE_METODO: Record<string, string> = { efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', qr: 'QR', fiado: 'Fiado' };

const fila = (izq: React.ReactNode, der: React.ReactNode, fuerte = false) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', fontSize: 17, fontWeight: fuerte ? 800 : 500 }}>
    <span>{izq}</span><span style={{ fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>{der}</span>
  </div>
);

const CerrarDiaPage: React.FC = () => {
  const { comercio, sucursalActiva } = useAuth();
  const { state: { outboxLen: cola } } = useVentas();
  const { state } = useStore();
  const history = useHistory();
  const [ventas, setVentas] = useState<VentaCaja[]>([]);
  const [cierres, setCierres] = useState<Cierre[]>([]);
  const [sinInternet, setSinInternet] = useState(false);
  const [cargando, setCargando] = useState(true); // antes mostraba "$0, nadie cerró caja" mientras buscaba
  const [hayDatos, setHayDatos] = useState(false); // sin internet desde el principio no hay números: "Vendido $0" era mentira
  const [toast, setToast] = useState('');

  const cargar = useCallback(async () => {
    if (!comercio) return;
    const inicio = new Date(); inicio.setHours(0, 0, 0, 0);
    const desde = inicio.toISOString();
    const pedirVentas = todas<VentaCaja>((a, b) => {
      let q = supabase.from('ventas_ventas').select('id, total, metodo_pago, fiado').eq('comercio_id', comercio.id).eq('anulada', false).gte('fecha', desde);
      if (sucursalActiva) q = q.eq('sucursal_id', sucursalActiva.id);
      return q.order('fecha').order('id').range(a, b);
    }).catch(() => null);
    let qc = supabase.from('ventas_cierres').select('cajero_nombre, total, diferencia').eq('comercio_id', comercio.id).gte('hasta', desde);
    if (sucursalActiva) qc = qc.eq('sucursal_id', sucursalActiva.id);
    const [rv, rc] = await Promise.all([pedirVentas, qc]);
    setSinInternet(!rv || !!rc.error);
    if (rv) { setVentas(rv); setHayDatos(true); }
    if (!rc.error) setCierres((rc.data ?? []) as Cierre[]);
    setCargando(false);
  }, [comercio, sucursalActiva]);
  useEffect(() => { cargar(); }, [cargar]);
  useAlVolver(() => { cargar(); });

  const porMetodo = useMemo(() => totalesPorMetodo(ventas), [ventas]);
  const total = ventas.reduce((s, v) => s + Number(v.total), 0);

  // Lo que vence mañana (y lo ya vencido que sigue en góndola), del local activo.
  const hoy = fechaLocalISO(), manana = sumarFecha(1, 0);
  const nombre = useMemo(() => new Map(state.productos.map(p => [p.id, p.nombre])), [state.productos]);
  // Un renglón por producto: con dos compras del mismo queso, salía dos veces.
  const juntar = (vence: (fecha: string) => boolean) => {
    const m = new Map<string, number>();
    for (const l of state.lotes)
      if (l.cantidad > 0 && l.sucursalId === state.sucursalActivaId && vence(l.fechaVencimiento)) m.set(l.productoId, (m.get(l.productoId) ?? 0) + l.cantidad);
    return [...m].map(([id, cant]) => `${cant} ${nombre.get(id) ?? ''}`);
  };
  const vencenManana = juntar(f => f === manana);
  // Lo que vence hoy todavía se puede vender hoy: va aparte de lo vencido.
  const vencidos = juntar(f => f < hoy);
  const vencenHoy = juntar(f => f === hoy);

  const compartir = async () => {
    const lineas = [
      `Cierre del día ${new Date().toLocaleDateString('es-AR')} · ${comercio?.nombre ?? ''}`,
      `Vendido: ${formatMoney(total)} (${ventas.length} venta${ventas.length === 1 ? "" : "s"})`,
      ...Object.entries(porMetodo).map(([m, v]) => `• ${NOMBRE_METODO[m] ?? m}: ${formatMoney(v)}`),
      ...cierres.map(c => `Caja de ${c.cajero_nombre ?? 'sin nombre'}: diferencia ${formatMoney(Number(c.diferencia ?? 0))}`),
      vencenManana.length ? `Vence mañana: ${vencenManana.join(', ')}` : 'Mañana no vence nada',
    ];
    const r = await compartirTexto(lineas.join('\n'), 'Cierre del día');
    if (r === 'copiado') setToast('Copiado: pegalo en WhatsApp');
    else if (r === 'error') setToast('No se pudo compartir');
  };

  return (
    <IonContent>
      <div style={{ padding: 'var(--space-4)', maxWidth: 560, margin: '0 auto', paddingBottom: 'calc(96px + var(--sab,env(safe-area-inset-bottom)))' }}>
        <BotonVolver titulo="Cerrar el día" />
        <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 16px' }}>
          {new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}{sucursalActiva ? ` · ${sucursalActiva.nombre}` : ''}
        </p>
        {sinInternet && <p role="alert" style={{ fontSize: 16, color: 'var(--danger)', marginBottom: 12 }}>{hayDatos ? 'Sin internet: lo de la caja puede estar incompleto.' : 'Sin internet: lo vendido y las cajas de hoy se ven cuando vuelva la señal. No se borró nada.'}</p>}
        {!sinInternet && cola > 0 && <p role="alert" style={{ fontSize: 16, color: 'var(--danger)', marginBottom: 12 }}>Hay {cola} {cola === 1 ? 'cambio' : 'cambios'} de este equipo sin subir: todavía no {cola === 1 ? 'cuenta' : 'cuentan'} acá.</p>}
        {cargando && <p role="status" style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-2)', marginBottom: 12 }}>Buscando lo de hoy…</p>}

        {!cargando && hayDatos && <>
        <Card style={{ padding: 16, marginBottom: 12 }}>
          {fila(`Vendido (${ventas.length} venta${ventas.length === 1 ? "" : "s"})`, formatMoney(total), true)}
          {Object.entries(porMetodo).map(([m, v]) => <React.Fragment key={m}>{fila(NOMBRE_METODO[m] ?? m, formatMoney(v))}</React.Fragment>)}
        </Card>

        <Card style={{ padding: 16, marginBottom: 12 }}>
          <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>Cajas de hoy</div>
          {cierres.length === 0
            ? <p style={{ fontSize: 16, color: 'var(--text-2)', margin: 0 }}>Nadie cerró caja todavía.</p>
            : cierres.map((c, i) => {
                const dif = Math.round(Number(c.diferencia ?? 0) * 100) / 100; // con centavos: $0,004 no es "faltó"
                return <React.Fragment key={i}>{fila(c.cajero_nombre ?? 'Sin nombre',
                  <span style={{ color: Math.abs(dif) < 0.01 ? 'var(--level-ok-fg)' : 'var(--danger)' }}>{Math.abs(dif) < 0.01 ? 'Cuadró' : `${dif > 0 ? 'Sobró' : 'Faltó'} ${formatMoney(Math.abs(dif))}`}</span>)}</React.Fragment>;
              })}
        </Card>
        </>}

        <Card style={{ padding: 16, marginBottom: 16 }}>
          <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>Para mañana</div>
          {/* Uno por renglón: en una sola línea con comas no se leía con la letra grande. */}
          {vencidos.length > 0 && <>
            <p style={{ fontSize: 16, color: 'var(--danger)', fontWeight: 700, margin: '0 0 4px' }}>Sacar de la góndola (vencido):</p>
            <ul style={{ margin: '0 0 8px', paddingLeft: 22, fontSize: 16, color: 'var(--danger)', lineHeight: 1.5 }}>
              {vencidos.slice(0, 8).map(v => <li key={v}>{v}</li>)}
              {vencidos.length > 8 && <li>y {vencidos.length - 8} más</li>}
            </ul>
            <Button variant="secondary" fullWidth onClick={() => history.push('/stock?nivel=vencido')} style={{ marginBottom: 10 }}>Ver lo vencido</Button>
          </>}
          {vencenHoy.length > 0 && <p style={{ fontSize: 16, fontWeight: 700, margin: '0 0 8px' }}>Vence hoy (al cerrar, sacalo): {vencenHoy.join(', ')}</p>}
          <p style={{ fontSize: 16, margin: 0 }}>
            {vencenManana.length ? `Vence mañana: ${vencenManana.join(', ')}` : 'Mañana no vence nada.'}
          </p>
        </Card>

        <Button variant="primary" size="lg" fullWidth onClick={compartir} disabled={!hayDatos} style={{ marginBottom: 10 }}>Mandar el resumen por WhatsApp</Button>
        <Button variant="secondary" size="lg" fullWidth onClick={() => history.push('/pedido')}>Ver qué tengo que pedir</Button>
      </div>
      <IonToast isOpen={!!toast} message={toast} duration={4500} position="top" onDidDismiss={() => setToast('')} />
    </IonContent>
  );
};

export default CerrarDiaPage;
