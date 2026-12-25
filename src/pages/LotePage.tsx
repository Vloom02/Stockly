import React, { useRef, useState } from 'react';
import { sumarFecha, fechaLocalISO } from '../lib/vencimientos';
import { useConfirm } from '../lib/useConfirm';
import { parseMonto, leerUnidades, MAX_UNIDADES, MAX_PLATA } from '../lib/numeros';
import { paraBuscar } from '../lib/texto';
import { useAtras } from '../lib/useAtras';
import { precioConMismaGanancia } from '../lib/liquidacion';
import { IonContent, IonPage, IonToast } from '@ionic/react';
import { useHistory, useParams, useLocation } from 'react-router-dom';
import {
  BanknotesIcon, TrashIcon, HeartIcon, CheckIcon,
} from '@heroicons/react/24/outline';
import {
  useStore, formatearFecha, colorNivel, formatearMoneda,
  calcularNivelAlerta, textoEstado, descuentoConfig,
} from '../context/StoreContext';
import { sugerirLiquidacion } from '../lib/liquidacion';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import { Field, Input } from '../components/ui/Input';
import ScannerModal from '../components/ScannerModal';
import { NivelBadge } from '../components/ui/Badge';
import { Header } from './ProductoPage';
import { useAuth } from '../context/AuthContext';
import { TagIcon as IcoTagIcon } from '@heroicons/react/24/outline';
import { useLectorFisico } from '../lib/useLectorFisico';
import { supabase } from '../lib/supabase';

interface RouteParams { id?: string; }

// Mismo fix que ProductoPage: Ionic reutiliza la instancia de la página entre
// /lote/A y /lote/nuevo (mismo Route) y el form arrastraba los datos del lote
// anterior → lotes duplicados. El key por :id (+productoId del query) remonta.
const LotePage: React.FC = () => {
  const { id } = useParams<RouteParams>();
  const { pathname, search } = useLocation();
  // Solo cuenta la dirección de ESTA pantalla: al pasar a otra pestaña cambia la de la app, el formulario se armaba
  // de nuevo y lo que se venía cargando se perdía.
  const propia = useRef(search);
  if (pathname === `/lote/${id}`) propia.current = search;
  return <LoteForm key={`${id ?? 'nuevo'}${propia.current}`} busqueda={propia.current} />;
};

const LoteForm: React.FC<{ busqueda: string }> = ({ busqueda: parametros }) => {
  const { state, addLote, updateLote, retirarLote, updateProducto } = useStore();
  const history = useHistory();
  const { esDueno, comercio } = useAuth();
  const confirmar = useConfirm();
  const { id } = useParams<RouteParams>();
  const esNuevo = id === 'nuevo' || !id;
  const loteId = !esNuevo ? id : undefined;

  const productoIdInicial = new URLSearchParams(parametros).get('productoId');
  const loteExistente = loteId ? state.lotes.find(l => l.id === loteId) : undefined;
  // Como estaba al abrir: lo que otro equipo corrija mientras tanto no se pisa con los valores viejos del formulario.
  const alAbrir = useRef(loteExistente);

  const [productoId, setProductoId] = useState<string>(
    loteExistente?.productoId ?? (productoIdInicial || '')
  );
  const [cantidad, setCantidad] = useState(loteExistente?.cantidad.toString() || '1');
  // Lo que había al abrir: si mientras tanto se vendió, se guarda el cambio de la persona (no el número viejo).
  const [cantidadAlAbrir] = useState(loteExistente?.cantidad ?? 0);
  const [fechaVencimiento, setFechaVencimiento] = useState(loteExistente?.fechaVencimiento || ''); // sin elegir: venía en "3 meses" y se guardaba sin mirar el envase
  const [diasAviso, setDiasAviso] = useState(loteExistente?.diasAviso.toString() || '');
  const [numeroLote, setNumeroLote] = useState(loteExistente?.numeroLote || '');

  // Cargar mercadería nueva = asistente de 3 pasos (una pregunta por pantalla).
  const [paso, setPaso] = useState<1 | 2 | 3>(productoIdInicial ? 2 : 1);
  const [busqueda, setBusqueda] = useState('');
  const [showScanner, setShowScanner] = useState(false);
  const [conNumeroLote, setConNumeroLote] = useState(false);
  const [showRetirar, setShowRetirar] = useState(false);
  const [tipoRetiro, setTipoRetiro] = useState<'retiro_venta' | 'retiro_vencido' | 'retiro_roto'>('retiro_venta');
  const [cantRetirar, setCantRetirar] = useState('');
  const [notasRetiro, setNotasRetiro] = useState('');
  // Lector físico: en el paso 1 de "Cargar" elige el producto por su código.
  const lectorRef = useLectorFisico<HTMLIonContentElement>(codigo => { if (esNuevo && paso === 1) elegirPorCodigo(codigo); });
  const [toast, setToast] = useState({ show: false, msg: '' });
  const [procesando, setProcesando] = useState(false); // anti doble-tap (guardar y retirar)
  const [listo, setListo] = useState<string | null>(null); // lo que se acaba de cargar
  // Costo de esta compra (opcional, solo el dueño): con la inflación el de la ficha quedaba viejo y la ganancia daba mal.
  const [costoTxt, setCostoTxt] = useState('');
  const [usarPrecio, setUsarPrecio] = useState(false); // cambiar el precio de venta es una decisión: se toca a propósito
  // Mostrar el override de días de aviso si el lote ya lo tenía seteado.
  const [mostrarAvanzado, setMostrarAvanzado] = useState(!!loteExistente?.diasAviso &&
    loteExistente.diasAviso !== state.productos.find(p => p.id === loteExistente.productoId)?.diasAvisoDefault);

  const producto = productoId ? state.productos.find(p => p.id === productoId) : undefined;
  const diasAvisoNum = parseInt(diasAviso, 10);
  // "abc" o vacío no son días: antes un NaN rompía el nivel de vencimiento del lote.
  const diasAvisoEf = Number.isFinite(diasAvisoNum) && diasAvisoNum >= 0 ? diasAvisoNum : (producto?.diasAvisoDefault || 7);
  const nivel = fechaVencimiento ? calcularNivelAlerta(fechaVencimiento, diasAvisoEf) : 'ok';
  // Compra vencida: lo que hay que hacer es sacarla, así que ese bloque va primero.
  const vencidaPrimero = !!loteExistente && nivel === 'vencido' && loteExistente.cantidad > 0;
  // Sugerencia de liquidación FEFO (si el lote está próximo a vencer y hay precio).
  const liq = producto && fechaVencimiento ? sugerirLiquidacion(nivel, producto.precio, descuentoConfig()) : null;

  const handleGuardar = async () => {
    // Se terminó o se borró desde la caja u otro equipo con esta pantalla abierta: guardar la cargaba de nuevo (stock fantasma).
    if (loteId && !loteExistente) { setToast({ show: true, msg: 'Esta compra ya no está: se vendió o se sacó toda. Volvé y, si entró más, cargala como nueva.' }); return; }
    if (!productoId) { setToast({ show: true, msg: 'Elegí un producto' }); return; }
    const cant = leerUnidades(cantidad);
    // Un lote que ya existe puede estar en 0 o en negativo y solo querer cambiarle la fecha.
    const cantOk = Number.isFinite(cant) && (cant > 0 || (!!loteExistente && (cant === 0 || cant === cantidadAlAbrir)));
    if (!cantOk) { setToast({ show: true, msg: 'Poné cuántas unidades hay (un número mayor que 0)' }); return; }
    if (cant > MAX_UNIDADES) { setToast({ show: true, msg: 'Esa cantidad es demasiado grande. ¿Se leyó un código de barras?' }); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaVencimiento)) { setToast({ show: true, msg: 'Elegí la fecha de vencimiento' }); return; }

    if (procesando) return;
    const costo = parseMonto(costoTxt);
    if (costoTxt.trim() && !(costo > 0 && costo <= MAX_PLATA)) { setPaso(2); setToast({ show: true, msg: 'Revisá cuánto te costó: escribí solo el número, por ejemplo 850 (o dejalo vacío)' }); return; }
    if (fechaVencimiento < fechaLocalISO() && !loteExistente
      && !(await confirmar(`Esa fecha (${formatearFecha(fechaVencimiento)}) ya pasó: la mercadería entra vencida. ¿Cargarla igual?`, { okText: 'Cargar igual', peligro: true }))) return;
    const datos = {
      productoId: productoId,
      sucursalId: state.sucursalActivaId,
      cantidad: loteExistente ? loteExistente.cantidad + (cant - cantidadAlAbrir) : cant,
      fechaVencimiento,
      diasAviso: diasAvisoEf,
      numeroLote: numeroLote.trim() || undefined,
    };
    setProcesando(true);
    try {
      if (loteExistente) { await updateLote({ ...loteExistente, ...datos }, alAbrir.current ?? loteExistente); history.goBack(); }
      else {
        await addLote(datos);
        let precioNuevo: number | null = null;
        if (esDueno && producto && costo > 0 && costo !== producto.costo) {
          precioNuevo = usarPrecio ? precioConMismaGanancia(producto.costo, producto.precio, costo) : null;
          await updateProducto({ ...producto, costo, ...(precioNuevo ? { precio: precioNuevo } : {}) });
        }
        setListo(`${cant} de ${producto?.nombre ?? 'mercadería'}, vence ${formatearFecha(fechaVencimiento)}`
          + (precioNuevo && producto && precioNuevo !== producto.precio ? `. Precio nuevo: ${formatearMoneda(precioNuevo)}` : ''));
      }
    } finally {
      setProcesando(false);
    }
  };

  // La oferta queda en la caja hasta el día que vence el lote. No baja del costo salvo en crítico (si no, se pierde plata).
  const ponerEnOferta = async (pctSugerido: number) => {
    if (!producto || !loteExistente) return;
    const tope = producto.costo && producto.precio > 0 && nivel !== 'critico'
      ? Math.floor((producto.precio - producto.costo) * 100 / producto.precio) : 90; // así: (1 - 0,8) * 100 daba 19
    const pct = Math.min(pctSugerido, tope);
    if (pct <= 0) { setToast({ show: true, msg: 'Con este costo no hay margen para descontar sin perder plata' }); return; }
    // Se confirma con el descuento que de verdad se pone (puede ser menos que el sugerido, para no perder plata).
    const nuevoPrecio = Math.round(producto.precio * (100 - pct)) / 100;
    if (!(await confirmar(`¿Poner ${producto.nombre} a ${formatearMoneda(nuevoPrecio)} (−${pct}%) en la caja hasta el ${formatearFecha(loteExistente.fechaVencimiento)}?`
      + (pct < pctSugerido ? ` Es menos que el ${pctSugerido}% sugerido para no vender por debajo del costo.` : ''), { okText: 'Poner en oferta' }))) return;
    setProcesando(true);
    const { error } = await supabase.from('ventas_liquidaciones').upsert(
      { comercio_id: comercio?.id, producto_id: producto.id, pct, hasta: loteExistente.fechaVencimiento },
      { onConflict: 'comercio_id,producto_id' });
    setProcesando(false);
    setToast({ show: true, msg: error
      ? (navigator.onLine ? 'No se pudo poner la oferta. Probá de nuevo.' : 'Sin internet: la oferta se pone con conexión')
      : `En oferta en la caja: −${pct}% hasta el ${formatearFecha(loteExistente.fechaVencimiento)}` });
  };

  const handleRetirar = async () => {
    if (!loteExistente?.id || procesando) return;
    const cant = leerUnidades(cantRetirar);
    if (!Number.isFinite(cant) || cant <= 0 || cant > loteExistente.cantidad) {
      setToast({ show: true, msg: `Poné cuántas sacás: un número de 1 a ${loteExistente.cantidad}` }); return;
    }
    setProcesando(true);
    try {
      await retirarLote(loteExistente.id, tipoRetiro, cant, notasRetiro.trim() || undefined);
      history.goBack();
    } finally {
      setProcesando(false);
    }
  };

  // "Atrás" de Android en el asistente vuelve un paso, como la flecha de arriba (antes salía y se perdía lo cargado).
  const pagina = useRef<HTMLDivElement>(null);
  useAtras(esNuevo && paso > 1 && !listo, pagina, () => setPaso(p => (p - 1) as 1 | 2));

  const elegirPorCodigo = (codigo: string) => {
    const p = state.productos.find(x => x.codigoBarras === codigo);
    if (p) { setProductoId(p.id ?? ''); setPaso(2); } else { setBusqueda(codigo); setToast({ show: true, msg: 'No hay un producto con ese código' }); }
  };

  if (esNuevo) {
    const q = paraBuscar(busqueda);
    const lista = state.productos
      .filter(p => !q || paraBuscar(p.nombre).includes(q) || (p.codigoBarras ?? '').includes(q))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
    const encontrados = lista.length;
    lista.splice(40);
    const cant = leerUnidades(cantidad) || 0;
    const sumar = (n: number) => setCantidad(String(Math.max(1, cant + n)));
    const atras = () => (paso > 1 ? setPaso((paso - 1) as 1 | 2) : history.goBack());
    // Guardado: se dice qué se cargó y se sigue (antes volvía atrás sin avisar y había que empezar de cero).
    if (listo) return (
      <IonPage>
        <IonContent style={{ '--background': 'var(--bg)' } as React.CSSProperties}>
          <div style={{ padding: '20px 16px calc(110px + var(--sab,env(safe-area-inset-bottom))) 16px', maxWidth: 640, margin: '0 auto' }}>
            <Header title="Cargar mercadería" onBack={() => history.goBack()} />
            <div role="status" className="tarjeta anim-pop" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 18, marginBottom: 18 }}>
              <CheckIcon width={34} height={34} style={{ color: 'var(--level-ok-fg)', flexShrink: 0 }} aria-hidden="true" />
              <span style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.3 }}>Listo: {listo}</span>
            </div>
            <Button variant="primary" size="lg" fullWidth style={{ marginBottom: 10 }}
              onClick={() => history.replace(`/lote/nuevo?otro=${Date.now()}`)}>Cargar otro</Button>
            <Button variant="secondary" size="lg" fullWidth onClick={() => history.goBack()}>Terminé</Button>
          </div>
        </IonContent>
      </IonPage>
    );
    const titulos = { 1: '¿Qué producto entró?', 2: '¿Cuántas unidades entraron?', 3: '¿Cuándo vence?' };

    return (
      <IonPage>
        <IonContent ref={lectorRef} style={{ '--background': 'var(--bg)' } as React.CSSProperties}>
          <div ref={pagina} style={{ padding: '20px 16px calc(110px + var(--sab,env(safe-area-inset-bottom))) 16px', maxWidth: 640, margin: '0 auto' }}>
            <Header title="Cargar mercadería" onBack={atras} />

            {/* Progreso: 3 tramos y texto */}
            <div aria-label={`Paso ${paso} de 3`} style={{ marginBottom: 18 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 6 }}>
                {[1, 2, 3].map(n => (
                  <span key={n} className="barra-paso" style={{ height: 8, borderRadius: 4, background: n <= paso ? 'var(--brand-500)' : 'var(--surface-2)' }} />
                ))}
              </div>
              <span style={{ fontSize: 16, color: 'var(--text-2)', fontWeight: 600 }}>Paso {paso} de 3</span>
            </div>

            <div key={paso} className="anim-paso">
              <h2 style={{ fontSize: 24, fontWeight: 800, margin: '0 0 6px', lineHeight: 1.2 }}>{titulos[paso]}</h2>
              {paso > 1 && producto && (
                <p style={{ fontSize: 17, color: 'var(--text-2)', margin: '0 0 16px' }}>{producto.nombre}</p>
              )}

              {paso === 1 && (
                <>
                  <div style={{ display: 'flex', gap: 8, margin: '12px 0 14px' }}>
                    <div style={{ flex: 1 }}>
                      <Input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Escribí el nombre" aria-label="Buscar producto" />
                    </div>
                    <button type="button" onClick={() => setShowScanner(true)} className="pressable boton-marca" aria-label="Escanear el código"
                      style={{ minWidth: 56, minHeight: 48, borderRadius: 'var(--radius)', border: 'none', fontSize: 16, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', padding: '0 12px' }}>
                      Escanear
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {lista.map((p, i) => (
                      <button key={p.id} type="button" className="pressable anim-entrar"
                        onClick={() => { setProductoId(p.id ?? ''); setPaso(2); }}
                        style={{ '--i': Math.min(i, 10), display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minHeight: 62, padding: '10px 16px', borderRadius: 'var(--radius-lg)', border: 'none', boxShadow: 'var(--shadow-sm)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', color: 'var(--text)' } as React.CSSProperties}>
                        <span style={{ fontSize: 18, fontWeight: 700 }}>{p.nombre}</span>
                        <span style={{ fontSize: 16, color: 'var(--text-2)' }}>{p.categoria}</span>
                      </button>
                    ))}
                    {lista.length === 0 && (
                      <p style={{ fontSize: 17, color: 'var(--text-2)', textAlign: 'center', padding: 20 }}>
                        No encontré ese producto.
                      </p>
                    )}
                    {encontrados > lista.length && (
                      <p role="status" style={{ fontSize: 16, color: 'var(--text-2)', textAlign: 'center', padding: '8px 0' }}>
                        Se ven {lista.length} de {encontrados}. Escribí el nombre para encontrar el resto.
                      </p>
                    )}
                  </div>
                  <p style={{ fontSize: 16, color: 'var(--text-2)', marginTop: 16, textAlign: 'center' }}>
                    {esDueno
                      ? <>¿No está? <button type="button" onClick={() => history.push('/producto/nuevo')} style={{ background: 'none', border: 'none', color: 'var(--marca-texto)', fontWeight: 700, cursor: 'pointer', padding: 0, fontFamily: 'inherit', fontSize: 16, minHeight: 44 }}>Crear producto nuevo</button></>
                      : '¿No está? Pedile al dueño que cree el producto.'}
                  </p>
                </>
              )}

              {paso === 2 && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(48px, 64px) minmax(0, 120px) minmax(48px, 64px)', alignItems: 'center', justifyContent: 'center', gap: 12, margin: '18px 0' }}>
                    <button type="button" onClick={() => sumar(-1)} className="pressable" aria-label="Una menos"
                      style={{ width: '100%', height: 64, borderRadius: 'var(--radius-lg)', border: 'none', boxShadow: 'var(--shadow-sm)', background: 'var(--surface)', fontSize: 32, fontWeight: 700, color: 'var(--text)', cursor: 'pointer' }}>−</button>
                    <input className="campo" value={cantidad} onChange={e => setCantidad(e.target.value.replace(/\D/g, ''))} inputMode="numeric" aria-label="Cantidad de unidades"
                      onFocus={e => e.target.select()}
                      style={{ width: '100%', minWidth: 0, height: 72, textAlign: 'center', fontSize: 40, fontWeight: 800, borderRadius: 'var(--radius-lg)', border: '2px solid var(--brand-500)', color: 'var(--text)', fontFamily: 'inherit' }} />
                    <button type="button" onClick={() => sumar(1)} className="pressable" aria-label="Una más"
                      style={{ width: '100%', height: 64, borderRadius: 'var(--radius-lg)', border: 'none', boxShadow: 'var(--shadow-sm)', background: 'var(--surface)', fontSize: 32, fontWeight: 700, color: 'var(--text)', cursor: 'pointer' }}>+</button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginBottom: 20 }}>
                    {[6, 12, 24, 48].map(n => (
                      <button key={n} type="button" onClick={() => setCantidad(String(n))} className="pressable" aria-pressed={cant === n}
                        style={{ minHeight: 52, borderRadius: 'var(--radius)', border: cant === n ? '3px solid var(--brand-500)' : '2px solid transparent', boxShadow: 'var(--shadow-sm)', background: cant === n ? 'var(--marca-suave)' : 'var(--surface)', fontSize: 18, fontWeight: 700, color: 'var(--text)', cursor: 'pointer', fontFamily: 'inherit' }}>
                        {n}
                      </button>
                    ))}
                  </div>
                  {esDueno && producto && (() => {
                    const costo = parseMonto(costoTxt);
                    const precio = costo > 0 ? precioConMismaGanancia(producto.costo, producto.precio, costo) : null;
                    return (
                      <div style={{ marginBottom: 20 }}>
                        <Field label="¿Cuánto te costó cada uno? (si no lo sabés, dejalo vacío)">
                          <Input value={costoTxt} onChange={e => setCostoTxt(e.target.value)} inputMode="decimal"
                            placeholder={producto.costo ? `Antes: ${formatearMoneda(producto.costo)}` : 'Ej: 850'} />
                        </Field>
                        {precio && precio !== producto.precio && (
                          <button type="button" onClick={() => setUsarPrecio(!usarPrecio)} aria-pressed={usarPrecio} className="pressable"
                            style={{ width: '100%', minHeight: 56, marginTop: 8, padding: '10px 14px', borderRadius: 'var(--radius)', textAlign: 'left',
                              border: usarPrecio ? '3px solid var(--brand-500)' : '2px solid var(--border)', background: usarPrecio ? 'var(--marca-suave)' : 'var(--surface)',
                              color: 'var(--text)', fontSize: 16, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                            {usarPrecio ? '✓ ' : ''}Cambiar el precio a {formatearMoneda(precio)} para ganar lo mismo que antes (hoy {formatearMoneda(producto.precio)})
                          </button>
                        )}
                      </div>
                    );
                  })()}
                  <Button variant="primary" size="lg" fullWidth disabled={cant <= 0}
                    onClick={() => cant > MAX_UNIDADES ? setToast({ show: true, msg: 'Esa cantidad es demasiado grande. ¿Se leyó un código de barras?' }) : setPaso(3)}>Siguiente</Button>
                </>
              )}

              {paso === 3 && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, margin: '14px 0 10px' }}>
                    {ATAJOS_VENCIMIENTO.map(a => {
                      const valor = sumarFecha(a.dias, a.meses);
                      const activo = valor === fechaVencimiento;
                      return (
                        <button key={a.label} type="button" onClick={() => setFechaVencimiento(valor)} aria-pressed={activo} className="pressable"
                          style={{ minHeight: 56, borderRadius: 'var(--radius)', border: activo ? '3px solid var(--brand-500)' : '2px solid transparent', boxShadow: 'var(--shadow-sm)', background: activo ? 'var(--marca-suave)' : 'var(--surface)', color: 'var(--text)', fontSize: 17, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                          {a.label}
                        </button>
                      );
                    })}
                  </div>
                  <Field label="O elegí la fecha exacta">
                    <Input type="date" value={fechaVencimiento} onChange={e => setFechaVencimiento(e.target.value)} />
                  </Field>
                  {fechaVencimiento && (
                    <p style={{ fontSize: 17, fontWeight: 600, color: colorNivel(nivel), margin: '4px 0 14px' }}>
                      {cant} {cant === 1 ? 'unidad' : 'unidades'} · {textoEstado(fechaVencimiento)} ({formatearFecha(fechaVencimiento)})
                    </p>
                  )}
                  {conNumeroLote ? (
                    <Field label="Número de lote del paquete (opcional)">
                      <Input value={numeroLote} onChange={e => setNumeroLote(e.target.value)} placeholder="Opcional" />
                    </Field>
                  ) : (
                    <button type="button" onClick={() => setConNumeroLote(true)}
                      style={{ background: 'none', border: 'none', color: 'var(--marca-texto)', fontWeight: 600, fontSize: 16, cursor: 'pointer', padding: '8px 0', marginBottom: 8, minHeight: 44, fontFamily: 'inherit' }}>
                      + Agregar número de lote del paquete
                    </button>
                  )}
                  <Button variant="primary" size="lg" fullWidth onClick={handleGuardar} disabled={procesando}
                    icon={<CheckIcon width={22} height={22} />}>
                    {procesando ? 'Guardando…' : 'Guardar'}
                  </Button>
                </>
              )}
            </div>
          </div>

          {showScanner && (
            <ScannerModal
              onCodigoDetectado={(codigo) => { setShowScanner(false); elegirPorCodigo(codigo); }}
              onCancel={() => setShowScanner(false)}
            />
          )}
          <IonToast isOpen={toast.show} message={toast.msg} duration={4500}
            onDidDismiss={() => setToast({ show: false, msg: '' })} />
        </IonContent>
      </IonPage>
    );
  }

  const bloqueRetiros = (
        <>
          {loteExistente && loteExistente.cantidad < 0 && (
            <Card padding="md" style={{ marginBottom: 12, border: '2px solid var(--level-vencido-fg)' }}>
              <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 4, color: 'var(--level-vencido-fg)' }}>Se vendió sin stock</h2>
              <p style={{ fontSize: 16, color: 'var(--text-2)', margin: 0 }}>
                Faltan {-loteExistente.cantidad} unid. que se vendieron antes de cargarlas. Cuando cargues mercadería de este producto se descuentan solas. En Historial está quién las vendió.
              </p>
            </Card>
          )}
          {loteExistente && loteExistente.cantidad > 0 && (
            <Card padding="md" style={{ marginBottom: 12, border: vencidaPrimero ? '2px solid var(--level-vencido-fg)' : undefined }}>
              <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 4 }}>{vencidaPrimero ? 'Esta mercadería está vencida' : 'Sacar mercadería'}</h2>
              <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 12px' }}>
                {vencidaPrimero ? 'Sacala de la góndola y tocá "Vencido" para anotarla.' : 'Vendela por la caja, o anotá si se venció o se rompió. Queda en el historial.'}
              </p>
              {!showRetirar ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                  {/* Vender va por la caja: así entra al arqueo, a la ganancia y al pedido sugerido. */}
                  <RetiroBtn icon={<BanknotesIcon width={20} height={20} />} label="Vender" color="var(--marca-texto)"
                    onClick={() => history.push(`/ventas?producto=${loteExistente.productoId}`)} />
                  <RetiroBtn icon={<TrashIcon width={20} height={20} />} label="Vencido" color="var(--danger)"
                    onClick={() => { setTipoRetiro('retiro_vencido'); setCantRetirar(loteExistente.cantidad.toString()); setShowRetirar(true); }} />
                  <RetiroBtn icon={<HeartIcon width={20} height={20} />} label="Roto" color="var(--warning)"
                    onClick={() => { setTipoRetiro('retiro_roto'); setShowRetirar(true); }} />
                </div>
              ) : (
                <>
                  <Field label={`¿Cuántas unidades? (hay ${loteExistente.cantidad})`}>
                    <Input value={cantRetirar} onChange={e => setCantRetirar(e.target.value)} inputMode="numeric" />
                  </Field>
                  <Field label="Notas">
                    <Input value={notasRetiro} onChange={e => setNotasRetiro(e.target.value)}
                      placeholder="Opcional" />
                  </Field>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Button variant="secondary" size="lg" fullWidth
                      onClick={() => { setShowRetirar(false); setCantRetirar(''); setNotasRetiro(''); }}>
                      Cancelar</Button>
                    <Button variant="primary" size="lg" fullWidth onClick={handleRetirar} disabled={procesando}>
                      {procesando ? 'Guardando…' : 'Anotar'}</Button>
                  </div>
                </>
              )}
            </Card>
          )}
        </>
  );

  return (
    <IonPage>
      <IonContent style={{ '--background': 'var(--bg)' } as any}>
        <div className="animate-fade-in" style={{
          padding: '20px 16px calc(96px + var(--sab,env(safe-area-inset-bottom))) 16px',
          maxWidth: 640, margin: '0 auto',
        }}>
          <Header title={esNuevo ? 'Cargar mercadería' : 'Compra de mercadería'} onBack={() => history.goBack()} />

          {/* Preview del nivel */}
          {fechaVencimiento && (
            <Card padding="md" style={{
              marginBottom: 16,
              background: `var(--level-${nivel}-bg)`,
              borderColor: `var(--level-${nivel}-border)`,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <NivelBadge nivel={nivel} size="md" />
                  <div style={{ fontSize: 16, color: 'var(--text-2)', marginTop: 6 }}>
                    {textoEstado(fechaVencimiento)}
                  </div>
                </div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 800, color: colorNivel(nivel), letterSpacing: '-0.02em' }}>
                  {formatearFecha(fechaVencimiento)}
                </div>
              </div>

              {liq?.aplicar && (
                <div style={{
                  marginTop: 12, paddingTop: 12, borderTop: '1px dashed var(--border)',
                  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                }}>
                  <IcoTagIcon width={22} height={22} style={{ flexShrink: 0 }} />
                  <div style={{ fontSize: 16, lineHeight: 1.4, flex: '1 1 200px' }}>
                    <strong>Para que no se venza:</strong> vendé a{' '}
                    <strong style={{ color: 'var(--marca-texto)' }}>{formatearMoneda(liq.precioFinal)}</strong>{' '}
                    <span style={{ color: 'var(--text-2)' }}>
                      (−{liq.pct}%, en vez de {formatearMoneda(liq.precioOriginal)})
                    </span>
                    <div style={{ fontSize: 16, color: 'var(--text-2)', marginTop: 2 }}>
                      Rematalo antes de que venza para no perder el stock.
                    </div>
                  </div>
                  {esDueno && producto && loteExistente && (
                    <Button variant="primary" size="lg" fullWidth disabled={procesando} onClick={() => ponerEnOferta(liq.pct)}>
                      Poner en oferta en la caja
                    </Button>
                  )}
                </div>
              )}
            </Card>
          )}

          {vencidaPrimero && bloqueRetiros}

          <Card padding="md" style={{ marginBottom: 12 }}>
            <Field label="Producto">
              <div style={{ fontSize: 18, fontWeight: 700, padding: '6px 0' }}>{producto?.nombre ?? '—'}</div>
            </Field>
            {!loteExistente && !esDueno && (
              <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '-6px 0 12px' }}>
                ¿No está? Pedile al dueño que cree el producto.
              </p>
            )}
            {!loteExistente && esDueno && (
              <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '-6px 0 12px' }}>
                ¿No está? <button type="button" onClick={() => history.push('/producto/nuevo')}
                  style={{ background: 'none', border: 'none', color: 'var(--marca-texto)', fontWeight: 600, cursor: 'pointer', padding: 0, fontFamily: 'inherit', fontSize: 16 }}>
                  Crear producto nuevo</button>
              </p>
            )}

            <Field label="Cantidad" required>
              <Input value={cantidad} onChange={e => setCantidad(e.target.value)} inputMode="numeric" />
            </Field>

            <Field label="Fecha de vencimiento" required>
              {/* Atajos: elegir "en 1 mes" es más fácil que manejar el calendario. */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 8 }}>
                {ATAJOS_VENCIMIENTO.map(a => {
                  const valor = sumarFecha(a.dias, a.meses);
                  const activo = valor === fechaVencimiento;
                  return (
                    <button key={a.label} type="button" onClick={() => setFechaVencimiento(valor)} aria-pressed={activo}
                      style={{ minHeight: 48, borderRadius: 'var(--radius)', border: activo ? '2px solid var(--brand-500)' : '2px solid transparent', boxShadow: 'var(--shadow-sm)', background: activo ? 'var(--marca-suave)' : 'var(--surface)', color: 'var(--text)', fontSize: 16, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                      {a.label}
                    </button>
                  );
                })}
              </div>
              <Input type="date" value={fechaVencimiento} onChange={e => setFechaVencimiento(e.target.value)} />
            </Field>

            {/* Override de días de aviso: avanzado, oculto por defecto (ya hay un
                default por producto y un umbral global; mostrarlo siempre confundía). */}
            {!mostrarAvanzado ? (
              <button type="button" onClick={() => setMostrarAvanzado(true)}
                style={{ background: 'none', border: 'none', color: 'var(--marca-texto)', fontWeight: 700, cursor: 'pointer', padding: 0, minHeight: 48, textAlign: 'left', fontFamily: 'inherit', fontSize: 16 }}>
                + Avisar con otros días para esta compra
              </button>
            ) : (
              <Field label="Días de aviso (solo esta compra)" hint={`Si lo dejás vacío, avisa ${producto?.diasAvisoDefault ?? 7} días antes (lo que dice el producto)`}>
                <Input value={diasAviso} onChange={e => setDiasAviso(e.target.value)} inputMode="numeric"
                  placeholder={producto?.diasAvisoDefault.toString()} />
              </Field>
            )}

            <Field label="Número de lote del paquete (opcional)">
              <Input value={numeroLote} onChange={e => setNumeroLote(e.target.value)} placeholder="Opcional" />
            </Field>
            {producto?.proveedor && (
              <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '-4px 0 4px' }}>
                Proveedor: <strong>{producto.proveedor}</strong> <span style={{ color: 'var(--text-3)' }}>(se edita en el producto)</span>
              </p>
            )}

            <Button variant="primary" size="lg" fullWidth onClick={handleGuardar} disabled={procesando}
              icon={<CheckIcon width={18} height={18} />} style={{ marginTop: 8 }}>
              {procesando ? 'Guardando…' : esNuevo ? 'Guardar' : 'Guardar cambios'}
            </Button>
          </Card>

          {!vencidaPrimero && bloqueRetiros}
        </div>

        <IonToast isOpen={toast.show} message={toast.msg} duration={4500}
          onDidDismiss={() => setToast({ show: false, msg: '' })} />
      </IonContent>
    </IonPage>
  );
};

const RetiroBtn: React.FC<{ icon: React.ReactNode; label: string; color: string; onClick: () => void }> =
  ({ icon, label, color, onClick }) => (
    <button type="button" onClick={onClick}
      style={{
        background: 'var(--surface-2)', border: `1px solid var(--border)`,
        borderRadius: 'var(--radius)', padding: '14px 4px', minHeight: 72, color,
        cursor: 'pointer', display: 'flex', flexDirection: 'column',
        alignItems: 'center', gap: 6, fontFamily: 'inherit',
        fontWeight: 700, fontSize: 16, transition: 'all 150ms',
      }}
      onMouseEnter={e => { e.currentTarget.style.borderColor = color; }}
      onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}>
      {icon}{label}
    </button>
  );

const ATAJOS_VENCIMIENTO = [
  { label: '1 semana', dias: 7, meses: 0 },
  { label: '15 días', dias: 15, meses: 0 },
  { label: '1 mes', dias: 0, meses: 1 },
  { label: '3 meses', dias: 0, meses: 3 },
  { label: '6 meses', dias: 0, meses: 6 },
  { label: '1 año', dias: 0, meses: 12 },
];


export default LotePage;
