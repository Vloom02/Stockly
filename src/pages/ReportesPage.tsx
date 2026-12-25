import React, { useMemo, useState } from 'react';
import { IonContent, IonPage, IonToast } from '@ionic/react';
import { useHistory } from 'react-router-dom';
import {
  ChartPieIcon, CalendarDaysIcon, ArrowTrendingDownIcon, BanknotesIcon,
  ShoppingCartIcon, ShareIcon,
} from '@heroicons/react/24/outline';
import {
  useStore, formatearMoneda, formatearFecha,
} from '../context/StoreContext';
import { listaReposicion, reposicionATexto, MotivoReposicion } from '../lib/reportes';
import { compartirTexto } from '../lib/compartir';
import Card from '../components/ui/Card';
import EmptyState from '../components/ui/EmptyState';
import BarChart from '../components/ui/BarChart';
import CalendarioVencimientos from '../components/ui/Calendario';
import { Header } from './ProductoPage';


const ReportesPage: React.FC = () => {
  const { state, perdidasPorMes, distribucionPorCategoria, vencimientosDelMes, resumen, productosConLotes } = useStore();
  const history = useHistory();
  const [diaSeleccionado, setDiaSeleccionado] = useState<string | null>(null);
  const [aviso, setAviso] = useState('');

  const reposicion = useMemo(() => listaReposicion(productosConLotes(), 3), [productosConLotes]); // 3 = "queda poco" si la ficha no tiene mínimo

  const perdidas = useMemo(() => perdidasPorMes(6), [perdidasPorMes]);
  const distribucion = useMemo(() => distribucionPorCategoria(), [distribucionPorCategoria]);
  const res = useMemo(() => resumen(), [resumen]);

  const totalPerdido = useMemo(
    () => perdidas.reduce((s, p) => s + p.valorVencido + p.valorRoto, 0),
    [perdidas]
  );

  // Barras con nombre y valor al lado (antes una dona con leyenda de colores: emparejar
  // 8–10 colores con la leyenda es lo que más cuesta con el cristalino amarillento).
  const barrasCategorias = useMemo(() => {
    const top = distribucion.slice(0, 6);
    const resto = distribucion.slice(6).reduce((s, d) => s + d.valor, 0);
    return resto > 0 ? [...top, { categoria: 'Otras', valor: resto }] : top;
  }, [distribucion]);

  const lotesDelDia = useMemo(() => {
    if (!diaSeleccionado) return [];
    const prodPorId = new Map(state.productos.map(p => [p.id, p]));
    return state.lotes
      .filter(l => l.fechaVencimiento === diaSeleccionado && l.sucursalId === state.sucursalActivaId && l.cantidad > 0) // como el calendario
      .map(l => ({ lote: l, nombre: prodPorId.get(l.productoId)?.nombre || '(eliminado)' }));
  }, [diaSeleccionado, state.lotes, state.productos, state.sucursalActivaId]);

  const hayDatos = state.productos.length > 0;

  return (
    <IonPage>
      <IonContent style={{ '--background': 'var(--bg)' } as any}>
        <div className="animate-fade-in" style={{
          padding: '20px 16px calc(96px + var(--sab,env(safe-area-inset-bottom))) 16px',
          maxWidth: 760, margin: '0 auto',
        }}>
          <Header title="Reportes y pérdidas" onBack={() => history.goBack()} />

          {!hayDatos ? (
            <EmptyState
              icon={<ChartPieIcon width={32} height={32} />}
              title="Sin datos para mostrar"
              description="Cargá productos y mercadería para ver reportes y estadísticas."
            />
          ) : (
            <>
              {/* ─── Distribución por categoría ─────────────────────── */}
              <SectionHeader icon={<ChartPieIcon width={16} height={16} />} title="Valor por categoría" />
              <Card padding="md" style={{ marginBottom: 16 }}>
                {distribucion.length === 0 ? (
                  <p style={{ textAlign: 'center', color: 'var(--text-2)', padding: 20, margin: 0, fontSize: 16 }}>
                    No hay stock cargado en esta sucursal
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-2)' }}>
                      Total <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', marginLeft: 6 }}>{formatearMoneda(res.valorTotal)}</span>
                    </div>
                    {barrasCategorias.map((d, i) => {
                      const pct = res.valorTotal > 0 ? (d.valor / res.valorTotal) * 100 : 0;
                      return (
                        <div key={d.categoria} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                            <span style={{ fontSize: 16, fontWeight: 700, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.categoria}</span>
                            <span style={{ fontSize: 16, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{formatearMoneda(d.valor)}</span>
                            <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-2)', minWidth: 40, textAlign: 'right' }}>{pct.toFixed(0)}%</span>
                          </div>
                          <div style={{ height: 12, borderRadius: 999, background: 'var(--surface-3)', boxShadow: 'var(--hundido)', overflow: 'hidden' }}>
                            <div className="anim-crecer" style={{ '--i': i, width: `${Math.max(pct, 1.5)}%`, height: '100%', borderRadius: 999, background: d.categoria === 'Otras' ? 'var(--text-3)' : 'var(--boton-marca)' } as React.CSSProperties} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* ─── Pérdidas mensuales ─────────────────────────────── */}
              <SectionHeader icon={<ArrowTrendingDownIcon width={16} height={16} />} title="Pérdidas por mes" />
              <Card padding="md" style={{ marginBottom: 16 }}>
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  marginBottom: 16,
                }}>
                  <div>
                    <div style={{ fontSize: 16, color: 'var(--text-2)', }}>
                      Total últimos 6 meses
                    </div>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 800, color: 'var(--level-vencido-fg)', letterSpacing: '-0.02em' }}>
                      {formatearMoneda(totalPerdido)}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 12, fontSize: 16 }}>
                    <LegendDot color="var(--level-vencido-fg)" label="Vencido" />
                    <LegendDot color="var(--level-aviso-fg)" label="Roto" />
                  </div>
                </div>
                {totalPerdido === 0 ? (
                  <p style={{ textAlign: 'center', color: 'var(--marca-texto)', padding: 16, margin: 0, fontSize: 16, fontWeight: 500 }}>
                    Sin pérdidas registradas. ¡Buen trabajo!
                  </p>
                ) : (
                  <BarChart
                    barras={perdidas.map(p => ({
                      etiqueta: p.etiqueta,
                      valor: p.valorVencido,
                      valorSecundario: p.valorRoto,
                    }))}
                    color="var(--level-vencido-fg)"
                    colorSecundario="var(--level-aviso-fg)"
                    formatear={(n) => n > 0 ? formatearMoneda(n) : ''}
                  />
                )}
              </Card>

              {/* ─── Lista de reposición ────────────────────────────── */}
              <SectionHeader icon={<ShoppingCartIcon width={16} height={16} />} title="Qué reponer" />
              <Card padding="md" style={{ marginBottom: 16 }}>
                {reposicion.length === 0 ? (
                  <p style={{ textAlign: 'center', color: 'var(--marca-texto)', padding: 16, margin: 0, fontSize: 16, fontWeight: 500 }}>
                    Nada para reponer por ahora.
                  </p>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                      <span style={{ fontSize: 16, color: 'var(--text-2)' }}>{reposicion.length} producto{reposicion.length !== 1 ? 's' : ''}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await compartirTexto(reposicionATexto(reposicion), 'Lista de reposición');
                          if (r === 'copiado') setAviso('Lista copiada: pegala donde quieras');
                          if (r === 'error') setAviso('No se pudo compartir la lista');
                        }}
                        className="pressable"
                        style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'var(--marca-suave)', color: 'var(--marca-texto)', border: '1px solid var(--brand-200)', borderRadius: 'var(--radius)', padding: '6px 14px', minHeight: 44, fontSize: 16, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                        <ShareIcon width={15} height={15} /> Compartir
                      </button>
                    </div>
                    {reposicion.slice(0, 30).map((it, i) => (
                      <div key={it.producto.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 0', borderBottom: i < Math.min(reposicion.length, 30) - 1 ? '1px solid var(--border)' : 'none' }}>
                        <span style={{ fontSize: 16, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: 8 }}>{it.producto.nombre}</span>
                        <MotivoBadge motivo={it.motivo} cantidad={it.cantidadTotal} vencido={it.nivelPeor === 'vencido'} />
                      </div>
                    ))}
                    {reposicion.length > 30 && (
                      <div style={{ textAlign: 'center', fontSize: 16, color: 'var(--text-3)', paddingTop: 8 }}>…y {reposicion.length - 30} más</div>
                    )}
                  </>
                )}
              </Card>

              {/* ─── Calendario de vencimientos ─────────────────────── */}
              <SectionHeader icon={<CalendarDaysIcon width={16} height={16} />} title="Calendario de vencimientos" />
              <Card padding="md">
                <CalendarioVencimientos
                  vencimientos={vencimientosDelMes}
                  onDiaClick={setDiaSeleccionado}
                />
              </Card>

              {/* Detalle del día seleccionado */}
              {diaSeleccionado && lotesDelDia.length > 0 && (
                <div className="animate-slide-up" style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8, color: 'var(--text-2)' }}>
                    Vencen el {formatearFecha(diaSeleccionado)}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {lotesDelDia.map(({ lote, nombre }) => (
                      <Card key={lote.id} padding="sm" onClick={() => history.push(`/lote/${lote.id}`)}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 16 }}>{nombre}</div>
                            <div style={{ fontSize: 16, color: 'var(--text-2)' }}>{lote.cantidad} unid.</div>
                          </div>
                          <BanknotesIcon width={18} height={18} style={{ color: 'var(--text-3)' }} />
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        <IonToast isOpen={!!aviso} message={aviso} duration={4500} onDidDismiss={() => setAviso('')} />
      </IonContent>
    </IonPage>
  );
};

const SectionHeader: React.FC<{ icon: React.ReactNode; title: string }> = ({ icon, title }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 11 }}>
    <span style={{ color: 'var(--marca-texto)', display: 'flex' }}>{icon}</span>
    <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, margin: 0, letterSpacing: '-0.01em', whiteSpace: 'nowrap' }}>{title}</h2>
    <span style={{ flex: 1, height: 0, borderTop: '1px solid var(--border)' }} />
  </div>
);

const LegendDot: React.FC<{ color: string; label: string }> = ({ color, label }) => (
  <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-2)' }}>
    <span style={{ width: 8, height: 8, borderRadius: 2, background: color }} />
    {label}
  </span>
);

const MotivoBadge: React.FC<{ motivo: MotivoReposicion; cantidad: number; vencido: boolean }> = ({ motivo, cantidad, vencido }) => {
  const cfg: Record<MotivoReposicion, { txt: string; fg: string; bg: string }> = {
    sin_stock: { txt: 'Sin stock', fg: 'var(--level-vencido-fg)', bg: 'var(--level-vencido-bg)' },
    por_vencer: vencido ? { txt: `Vencido · ${cantidad}`, fg: 'var(--level-vencido-fg)', bg: 'var(--level-vencido-bg)' }
      : { txt: `Por vencer · ${cantidad}`, fg: 'var(--level-urgente-fg)', bg: 'var(--level-urgente-bg)' },
    stock_bajo: { txt: `Queda ${cantidad}`, fg: 'var(--level-aviso-fg)', bg: 'var(--level-aviso-bg)' },
  };
  const c = cfg[motivo];
  return (
    <span style={{ flexShrink: 0, fontSize: 16, fontWeight: 600, color: c.fg, background: c.bg, padding: '3px 9px', borderRadius: 'var(--radius-full)', whiteSpace: 'nowrap' }}>
      {c.txt}
    </span>
  );
};

export default ReportesPage;
