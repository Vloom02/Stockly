// Etiquetas de precio (nombre + precio + código) para imprimir, o "Guardar como PDF".
// Se imprime una hoja armada aparte: imprimiendo la pantalla, en Android salía solo la primera página (lo que se ve).
import React, { useMemo, useState } from 'react';
import { IonContent, IonPage, IonToast } from '@ionic/react';
import { useHistory } from 'react-router-dom';
import { PrinterIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { useStore, formatearMoneda } from '../context/StoreContext';
import EmptyState from '../components/ui/EmptyState';
import { Header } from './ProductoPage';
import { useLectorFisico } from '../lib/useLectorFisico';
import { imprimirHtml } from '../lib/imprimir';
import { paraBuscar, escaparHtml } from '../lib/texto';
import { Input } from '../components/ui/Input';
import type { Producto } from '../types';

const hojaDeEtiquetas = (productos: Producto[]) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Etiquetas de precio</title><style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; color: #111; margin: 0; }
  div { display: inline-block; vertical-align: top; width: 33.33%; height: 36mm; padding: 4mm 3mm; border: 1px dashed #999; text-align: center; overflow: hidden; break-inside: avoid; }
  p { margin: 0; font-size: 12pt; line-height: 1.2; height: 2.4em; overflow: hidden; }
  b { display: block; font-size: 24pt; margin-top: 1mm; }
  small { font-family: monospace; font-size: 10pt; }
</style></head><body>${productos.map(p => `<div><p>${escaparHtml(p.nombre)}</p><b>${escaparHtml(formatearMoneda(p.precio))}</b><small>${escaparHtml(p.codigoBarras ?? '')}</small></div>`).join('')}</body></html>`;

const EtiquetasPage: React.FC = () => {
  const { state } = useStore();
  const history = useHistory();
  const [q, setQ] = useState('');
  const lectorRef = useLectorFisico<HTMLIonContentElement>(setQ); // lector físico: busca el producto
  const [mostrar, setMostrar] = useState(60); // de a 60 en pantalla: 1.000 etiquetas tardaban 4 s en aparecer
  const [error, setError] = useState(false);
  const imprimir = () => imprimirHtml('Etiquetas de precio', hojaDeEtiquetas(productos)).catch(() => setError(true));

  const productos = useMemo(() => {
    const t = paraBuscar(q);
    return state.productos
      .filter(p => p.activo)
      .filter(p => !t || paraBuscar(p.nombre).includes(t) || (p.codigoBarras ?? '').includes(t))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [state.productos, q]);

  return (
    <IonPage>
      <IonContent ref={lectorRef} style={{ '--background': 'var(--bg)' } as React.CSSProperties}>
        <div style={{ padding: '20px 16px calc(96px + var(--sab,env(safe-area-inset-bottom))) 16px', maxWidth: 760, margin: '0 auto' }}>
          <div>
            <Header title="Etiquetas de precio" onBack={() => history.goBack()} />

            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar producto…" aria-label="Buscar producto"
                  leftIcon={<MagnifyingGlassIcon width={18} height={18} />} />
              </div>
              <button
                type="button" onClick={imprimir} disabled={productos.length === 0}
                className="pressable boton-marca"
                style={{ display: 'flex', alignItems: 'center', gap: 7, border: 'none', borderRadius: 'var(--radius)', minHeight: 48, padding: '0 18px', fontSize: 17, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: productos.length === 0 ? 0.5 : 1 }}>
                <PrinterIcon width={17} height={17} /> Imprimir
              </button>
            </div>
            <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 14px' }}>
              {productos.length} etiqueta{productos.length !== 1 ? 's' : ''}. Tocá Imprimir para mandar a la impresora o guardar como PDF.
            </p>
          </div>

          {productos.length === 0 ? (
            <EmptyState icon={<PrinterIcon width={32} height={32} />} title={q ? 'Sin resultados' : 'Sin productos'}
              description={q ? 'Probá con otra búsqueda.' : 'Cuando cargues productos, acá salen sus etiquetas.'} />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
              {productos.slice(0, mostrar).map(p => (
                <div key={p.id} style={{ background: '#fff', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow-sm)', padding: '12px 12px 14px', textAlign: 'center' }}>
                  <div style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.25, minHeight: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#111' }}>
                    {p.nombre}
                  </div>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', color: '#111', marginTop: 4 }}>
                    {formatearMoneda(p.precio)}
                  </div>
                  {p.codigoBarras && (
                    <div style={{ fontFamily: 'monospace', fontSize: 16, letterSpacing: '0.08em', color: '#555', marginTop: 6 }}>
                      {p.codigoBarras}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {productos.length > mostrar && (
            <button type="button" onClick={() => setMostrar(m => m + 60)} className="pressable"
              style={{ width: '100%', marginTop: 12, minHeight: 56, border: 'none', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow-sm)', background: 'var(--surface)', color: 'var(--text)', fontSize: 17, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
              Ver más ({productos.length - mostrar} más)
            </button>
          )}
        </div>
        <IonToast isOpen={error} message="No se pudo abrir la impresión. Probá de nuevo." duration={4500} onDidDismiss={() => setError(false)} />
      </IonContent>
    </IonPage>
  );
};

export default EtiquetasPage;
