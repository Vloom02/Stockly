// ═══════════════════════════════════════════════════════════════════════════
// Promos (dueño): alta/baja de promociones por producto (2x1 o % por cantidad).
// Se gestionan ONLINE (tabla ventas_promos); el POS las cachea para offline.
// También muestra las rebajas por vencer (ventas_liquidaciones), que se ponen desde la mercadería.
// ═══════════════════════════════════════════════════════════════════════════
import React, { useEffect, useRef, useState } from 'react';
import { IonContent, IonToast } from '@ionic/react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useVentas } from '../context/VentasContext';
import { Card, Button, EmptyState, Input, Opciones, Skeleton } from '../components/ui';
import { useConfirm } from '../../lib/useConfirm';
import { TagIcon, TrashIcon, MagnifyingGlass } from '../components/ui/icons';
import { Producto } from '../types';

import { leerUnidades, parseMonto } from '../../lib/numeros';
import { fechaLocalISO } from '../../lib/vencimientos';
import BotonVolver from '../components/BotonVolver';
import { GiftIcon as IcoGiftIcon } from '@heroicons/react/24/outline';
interface PromoRow {
  id: string; producto_id: string; tipo: '2x1' | 'pct_cantidad';
  min_cant: number; pct: number; activa: boolean; nombre?: string;
}

interface RebajaRow { producto_id: string; pct: number; hasta: string; nombre: string }

const PromosPage: React.FC = () => {
  const { comercio } = useAuth();
  const confirmar = useConfirm();
  const [promos, setPromos] = useState<PromoRow[]>([]);
  const [rebajas, setRebajas] = useState<RebajaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [sinInternet, setSinInternet] = useState(false);
  const [toast, setToast] = useState({ show: false, msg: '', color: 'success' as 'success' | 'danger' });

  // Alta
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Producto[]>([]);
  const [prodElegido, setProdElegido] = useState<Producto | null>(null);
  const [tipo, setTipo] = useState<'2x1' | 'pct_cantidad'>('2x1');
  const [minCant, setMinCant] = useState('3');
  const [pct, setPct] = useState('10');

  const toast$ = (msg: string, ok = true) => setToast({ show: true, msg, color: ok ? 'success' : 'danger' });

  const load = async () => {
    if (!comercio) { setLoading(false); return; }
    setLoading(true);
    const [{ data, error }, r] = await Promise.all([
      supabase.from('ventas_promos')
        .select('id, producto_id, tipo, min_cant, pct, activa, productos(nombre)')
        .eq('comercio_id', comercio.id).order('creado_en', { ascending: false }),
      supabase.from('ventas_liquidaciones').select('producto_id, pct, hasta, productos(nombre)')
        .eq('comercio_id', comercio.id).gte('hasta', fechaLocalISO()).order('hasta'),
    ]);
    if (!r.error) setRebajas((r.data ?? []).map(x => ({ ...x, nombre: (x.productos as { nombre?: string } | null)?.nombre ?? '(producto)' })) as RebajaRow[]);
    // Sin señal se deja lo que se veía: decía "Sin ofertas · Creá la primera" y parecía que se habían borrado.
    setSinInternet(!!error);
    if (error) { setLoading(false); return; }
    setPromos((data ?? []).map((r) => ({ ...r, nombre: (r.productos as { nombre?: string } | null)?.nombre ?? '(producto)' })) as PromoRow[]);
    setLoading(false);
  };
  useEffect(() => { load(); }, [comercio]);

  // Igual que en Vender: busca en la mercadería que ya está en el equipo (antes cada tecla iba al servidor) y solo
  // vale la respuesta de lo último que se escribió.
  const { buscarPorNombre } = useVentas();
  const busquedaN = useRef(0);
  const buscar = async (q: string) => {
    setQuery(q);
    setProdElegido(null);
    const n = ++busquedaN.current;
    const r = q.length >= 2 ? await buscarPorNombre(q) : [];
    if (n === busquedaN.current) setResults(r);
  };

  const guardar = async () => {
    if (!comercio || !prodElegido) { toast$('Elegí un producto', false); return; }
    // Antes un 100 se guardaba como 90 y un campo vacío como 1%, sin avisar.
    const cuantos = leerUnidades(minCant), rebaja = parseMonto(pct);
    if (tipo === 'pct_cantidad') {
      if (!(cuantos >= 2 && cuantos <= 999)) { toast$('Poné desde cuántas unidades vale: 2 o más.', false); return; }
      if (!(rebaja >= 1 && rebaja <= 90)) { toast$('El descuento va de 1 a 90.', false); return; }
    }
    const fila = {
      comercio_id: comercio.id,
      producto_id: prodElegido.id,
      tipo,
      min_cant: tipo === '2x1' ? 2 : cuantos,
      pct: tipo === '2x1' ? 0 : rebaja,
      activa: true,
    };
    const { error } = await supabase.from('ventas_promos')
      .upsert(fila, { onConflict: 'comercio_id,producto_id' });
    if (error) { toast$(navigator.onLine ? 'No se pudo guardar la oferta. Probá de nuevo.' : 'Sin internet: las ofertas se guardan con conexión.', false); return; }
    toast$('Oferta guardada');
    setQuery(''); setResults([]); setProdElegido(null);
    load();
  };

  const borrar = async (p: PromoRow) => {
    if (!(await confirmar(`¿Quitar la oferta de "${p.nombre}"?`, { peligro: true, okText: 'Quitar' }))) return;
    const { error } = await supabase.from('ventas_promos').delete().eq('id', p.id);
    if (error) { toast$('No se pudo borrar', false); return; }
    setPromos(x => x.filter(y => y.id !== p.id));
  };

  const quitarRebaja = async (r: RebajaRow) => {
    if (!comercio || !(await confirmar(`¿Quitar la rebaja de "${r.nombre}"? Vuelve a cobrarse al precio de siempre.`, { peligro: true, okText: 'Quitar' }))) return;
    const { error } = await supabase.from('ventas_liquidaciones').delete().eq('comercio_id', comercio.id).eq('producto_id', r.producto_id);
    if (error) { toast$('No se pudo quitar. Probá de nuevo con internet.', false); return; }
    setRebajas(x => x.filter(y => y.producto_id !== r.producto_id));
  };

  const tarjeta = (clave: string, nombre: string, detalle: string, quitar: () => void) => (
    <Card key={clave} variant="bordered" style={{ padding: '12px 14px', marginBottom: 7 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <IcoGiftIcon width={22} height={22} style={{ flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 16, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{nombre}</div>
          <div style={{ fontSize: 16, color: 'var(--color-primary-dark)', fontWeight: 700 }}>{detalle}</div>
        </div>
        <button type="button" onClick={quitar} aria-label={`Quitar la oferta de ${nombre}`} className="pressable"
          style={{ minWidth: 48, minHeight: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8, border: 'none', boxShadow: 'var(--shadow-sm)', borderRadius: 'var(--radius)', background: 'var(--surface)', color: 'var(--color-danger)', cursor: 'pointer' }}>
          <TrashIcon size={22} />
        </button>
      </div>
    </Card>
  );

  const etiqueta = (p: PromoRow) =>
    p.tipo === '2x1' ? '2x1' : `−${p.pct}% llevando ${p.min_cant}+`;

  return (
    <IonContent style={{ '--background': 'var(--bg)' } as React.CSSProperties}>
      <div style={{ padding: 'var(--space-4)', maxWidth: 520, margin: '0 auto', paddingBottom: 'calc(96px + var(--sab,env(safe-area-inset-bottom)))' }}>
        <BotonVolver titulo="Ofertas" />
        {sinInternet && <p role="status" style={{ fontSize: 16, fontWeight: 600, margin: '0 0 10px' }}>Sin internet: las ofertas se ven cuando vuelva la señal. No se borró nada.</p>}
        <p style={{ fontSize: 16, color: 'var(--text-2)', marginBottom: 14 }}>
          2x1 o descuento por cantidad. Se aplican solas en el carrito.
        </p>

        {/* Alta */}
        <Card variant="bordered" style={{ padding: 14, marginBottom: 16 }}>
          <div style={{ position: 'relative', marginBottom: 10 }}>
            <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}>
              <MagnifyingGlass size={18} color="var(--text-3)" />
            </span>
            <input className="campo" value={prodElegido ? prodElegido.nombre : query} onChange={e => buscar(e.target.value)}
              placeholder="Buscar producto…" aria-label="Buscar el producto de la oferta"
              style={{ width: '100%', minHeight: 48, padding: '10px 14px 10px 38px', fontSize: 17, color: 'var(--text)', borderRadius: 'var(--radius)', outline: 'none' }} />
            {results.length > 0 && !prodElegido && (
              <div style={{ position: 'absolute', top: '105%', left: 0, right: 0, zIndex: 10, background: 'var(--surface)', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow-lg, 0 8px 24px rgba(0,0,0,.18))', overflow: 'hidden' }}>
                {results.map(r => (
                  <button key={r.id} type="button" onClick={() => { setProdElegido(r); setResults([]); }}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px', background: 'none', border: 'none', borderBottom: '1px solid var(--border)', color: 'var(--text)', fontSize: 16, minHeight: 48, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {r.nombre}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ marginBottom: 12 }}>
            <Opciones etiqueta="Tipo de oferta" columnas={2} valor={tipo} onChange={v => setTipo(v as '2x1' | 'pct_cantidad')}
              opciones={[{ valor: '2x1', etiqueta: '2x1' }, { valor: 'pct_cantidad', etiqueta: '% por cantidad' }]} />
          </div>

          {tipo === 'pct_cantidad' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'end' }}>
              <Input label="Llevando al menos" inputMode="numeric" value={minCant} onChange={setMinCant} />
              <Input label="Descuento (%)" inputMode="decimal" value={pct} onChange={setPct} />
            </div>
          )}

          <Button fullWidth onClick={guardar} disabled={!prodElegido}>Guardar oferta</Button>
        </Card>

        {/* Listado */}
        {loading ? (
          <><Skeleton height={60} style={{ marginBottom: 7 }} /><Skeleton height={60} /></>
        ) : promos.length === 0 ? (
          <EmptyState icon={<TagIcon size={44} color="var(--text-3)" />} title="Sin ofertas"
            description="Creá la primera arriba: elegí un producto y el tipo de oferta." />
        ) : (
          promos.map(p => tarjeta(p.id, p.nombre ?? '', etiqueta(p), () => borrar(p)))
        )}

        {rebajas.length > 0 && (
          <>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '20px 0 4px' }}>Rebajas por vencer</h2>
            <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 10px' }}>Las pusiste desde la mercadería. Se terminan solas el día que vence.</p>
            {rebajas.map(r => tarjeta(r.producto_id, r.nombre, `−${r.pct}% hasta el ${r.hasta.slice(8, 10)}/${r.hasta.slice(5, 7)}`, () => quitarRebaja(r)))}
          </>
        )}
      </div>
      <IonToast isOpen={toast.show} onDidDismiss={() => setToast(t => ({ ...t, show: false }))} message={toast.msg} duration={4500} position="top" color={toast.color} />
    </IonContent>
  );
};

export default PromosPage;
