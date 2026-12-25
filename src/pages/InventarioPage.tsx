// ═══════════════════════════════════════════════════════════════════════════
// Inventario físico / conteo guiado. Reconcilia el stock real vs el del sistema
// lote por lote. Al aplicar, usa updateLote (registra movimiento 'ajuste').
// ═══════════════════════════════════════════════════════════════════════════
import React, { useDeferredValue, useMemo, useRef, useState } from 'react';
import { IonContent, IonPage, IonToast, useIonViewWillEnter } from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { ClipboardDocumentCheckIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { useStore, formatearFecha } from '../context/StoreContext';
import EmptyState from '../components/ui/EmptyState';
import { Input } from '../components/ui/Input';
import { Header } from './ProductoPage';
import CampoCantidad from '../components/ui/CampoCantidad';
import { useLectorFisico } from '../lib/useLectorFisico';
import { useAtras } from '../lib/useAtras';
import { useConfirm } from '../lib/useConfirm';
import { paraBuscar } from '../lib/texto';
import { useVentas } from '../ventas/context/VentasContext';

const InventarioPage: React.FC = () => {
  const { state, lotesEnriquecidos, ajustarLotes, sincronizarAhora } = useStore();
  const { state: ventas } = useVentas();
  const history = useHistory();
  const [q, setQ] = useState('');
  const lectorRef = useLectorFisico<HTMLIonContentElement>(setQ); // lector físico: busca el producto
  const [conteo, setConteo] = useState<Record<string, string>>({});
  // Lo que decía el sistema cuando se empezó a contar cada lote: lo vendido después no se pisa.
  const [base, setBase] = useState<Record<string, number>>({});
  const [guardando, setGuardando] = useState(false);
  // De a 60: con miles de lotes, cada número que se escribía redibujaba miles de filas y la pantalla se trababa.
  const [mostrar, setMostrar] = useState(60);
  const [toast, setToast] = useState({ show: false, msg: '' });
  // Lo que vendió el otro equipo tiene que estar antes de contar: si no, el ajuste lo restaba otra vez.
  useIonViewWillEnter(() => { sincronizarAhora().catch(() => {}); });

  const todos = useMemo(() => [...lotesEnriquecidos()]
    .sort((a, b) => a.productoNombre.localeCompare(b.productoNombre) || a.fechaVencimiento.localeCompare(b.fechaVencimiento)),
  [lotesEnriquecidos]);
  const codigoDe = useMemo(() => new Map(state.productos.map(p => [p.id, p.codigoBarras ?? ''])), [state.productos]);

  // Por nombre o por código (el lector físico escribe el código). Diferido: lo que se escribe se ve enseguida.
  const buscado = useDeferredValue(q);
  const lotes = useMemo(() => {
    const t = paraBuscar(buscado);
    return todos.filter(l => !t || paraBuscar(l.productoNombre).includes(t) || codigoDe.get(l.productoId) === buscado.trim());
  }, [todos, buscado, codigoDe]);

  // Diferencias de TODOS los lotes contados, aunque la búsqueda los oculte (antes se perdían).
  const diferencias = useMemo(() => todos.filter(l => {
    const real = conteo[l.id!];
    return real !== undefined && real !== '' && parseInt(real, 10) !== (base[l.id!] ?? l.cantidad);
  }), [todos, conteo, base]);

  const confirmar = useConfirm();
  const pagina = useRef<HTMLDivElement>(null);
  const volver = async () => {
    if (diferencias.length > 0 && !(await confirmar('Todavía no aplicaste lo que contaste. Si salís ahora, se pierde.', { titulo: '¿Salir sin aplicar?', okText: 'Salir', peligro: true }))) return;
    history.goBack();
  };
  useAtras(diferencias.length > 0, pagina, volver);

  const aplicar = async () => {
    if (diferencias.length === 0) return;
    // Lo vendido sin internet todavía no está en los lotes: ajustar ahora lo restaría dos veces.
    // Las trabadas (en cuarentena) no se mandan solas: si contaran, el conteo quedaba bloqueado para siempre.
    const sinMandar = ventas.outboxLen - ventas.bloqueados;
    if (sinMandar > 0) {
      setToast({ show: true, msg: `Hay ${sinMandar} venta${sinMandar !== 1 ? 's' : ''} sin mandar. Conectate a internet, esperá que se manden y volvé a tocar "Corregir".` });
      return;
    }
    setGuardando(true);
    const porId = new Map(state.lotes.map(x => [x.id, x]));
    const nuevos = [];
    for (const l of diferencias) {
      const lote = porId.get(l.id);
      if (!lote) continue;
      const real = Math.max(0, parseInt(conteo[l.id!], 10) || 0);
      const desde = base[l.id!] ?? lote.cantidad;
      nuevos.push({ ...lote, cantidad: lote.cantidad + (real - desde) });
    }
    try {
      await ajustarLotes(nuevos);
      setConteo({});
      setBase({});
      setToast({ show: true, msg: `Listo: ${nuevos.length} ${nuevos.length !== 1 ? 'compras corregidas' : 'compra corregida'}` });
    } catch {
      setToast({ show: true, msg: 'No se pudo guardar el conteo. Probá de nuevo: lo que contaste sigue acá.' });
    }
    setGuardando(false);
  };

  return (
    <IonPage>
      <IonContent ref={lectorRef} style={{ '--background': 'var(--bg)' } as React.CSSProperties}>
        <div ref={pagina} style={{ padding: '20px 16px calc(110px + var(--sab,env(safe-area-inset-bottom))) 16px', maxWidth: 760, margin: '0 auto' }}>
          <Header title="Contar la mercadería" onBack={volver} />
          <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 14px', lineHeight: 1.5 }}>
            Contá lo que hay en góndola y anotá la cantidad real. Te marcamos las diferencias y las corregís todas juntas.
          </p>

          <div style={{ marginBottom: 10 }}>
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar producto…" aria-label="Buscar producto"
              leftIcon={<MagnifyingGlassIcon width={18} height={18} />} />
          </div>

          {/* Arriba y siempre a la vista: abajo, con el teclado abierto, tapaba el campo donde se estaba escribiendo. */}
          {(lotes.length > 0 || diferencias.length > 0) && (
            <div style={{ position: 'sticky', top: 8, zIndex: 20, padding: '10px 10px 10px 16px', marginBottom: 12, background: 'var(--surface)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-md)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span role="status" style={{ fontSize: 17, fontWeight: 700, color: diferencias.length ? 'var(--text)' : 'var(--text-2)' }}>
                {diferencias.length === 0 ? 'Sin diferencias' : diferencias.length === 1 ? '1 diferencia' : `${diferencias.length} diferencias`}
              </span>
              <button type="button" onClick={aplicar} disabled={guardando || diferencias.length === 0} className="pressable boton-marca"
                style={{ border: 'none', borderRadius: 'var(--radius)', minHeight: 48, padding: '0 20px', fontSize: 17, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: guardando || diferencias.length === 0 ? 0.5 : 1 }}>
                {guardando ? 'Corrigiendo…' : 'Corregir'}
              </button>
            </div>
          )}

          {lotes.length === 0 ? (
            <EmptyState icon={<ClipboardDocumentCheckIcon width={32} height={32} />} title={q ? 'Sin resultados' : 'Nada para contar'}
              description={q ? `No hay mercadería cargada con "${q.trim()}".` : 'No hay mercadería cargada en este local.'} />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {lotes.slice(0, mostrar).map(l => {
                const real = conteo[l.id!];
                const sistema = base[l.id!] ?? l.cantidad; // lo que decía al empezar a contarlo: es contra lo que se corrige
                const diff = real !== undefined && real !== '' ? parseInt(real, 10) - sistema : 0;
                return (
                  <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'var(--surface)', border: '1px solid ' + (diff !== 0 ? 'var(--brand-300)' : 'var(--border)'), borderRadius: 'var(--radius)', padding: '10px 12px' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>{l.productoNombre}</div>
                      <div style={{ fontSize: 16, color: 'var(--text-2)' }}>Vence {formatearFecha(l.fechaVencimiento)} · en la app: {sistema}</div>
                    </div>
                    {diff !== 0 && (
                      <span style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-mono)', color: diff > 0 ? 'var(--marca-texto)' : 'var(--level-vencido-fg)' }}>
                        {diff > 0 ? '+' : ''}{diff}
                      </span>
                    )}
                    <CampoCantidad
                      aria-label={`Cantidad real de ${l.productoNombre}`}
                      valor={real ?? ''} placeholder={String(sistema)} alLeerCodigo={setQ}
                      alCambiar={t => {
                        setConteo(c => ({ ...c, [l.id!]: t }));
                        // Vacío = todavía no lo contó: se olvida lo de antes, si no lo vendido hasta que lo cuente se restaba dos veces.
                        setBase(({ [l.id!]: antes, ...resto }) => (t === '' ? resto : { ...resto, [l.id!]: antes ?? l.cantidad }));
                      }}
                      style={{ width: 76, minHeight: 48, textAlign: 'center', padding: '8px 6px', borderRadius: 'var(--radius)', color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 18, fontWeight: 700 }}
                    />
                  </div>
                );
              })}
              {lotes.length > mostrar && (
                <button type="button" onClick={() => setMostrar(m => m + 60)} className="pressable"
                  style={{ minHeight: 56, border: 'none', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow-sm)', background: 'var(--surface)', color: 'var(--text)', fontSize: 17, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                  Ver más ({lotes.length - mostrar} más)
                </button>
              )}
            </div>
          )}
        </div>

        <IonToast isOpen={toast.show} message={toast.msg} duration={4500} onDidDismiss={() => setToast({ show: false, msg: '' })} />
      </IonContent>
    </IonPage>
  );
};

export default InventarioPage;
