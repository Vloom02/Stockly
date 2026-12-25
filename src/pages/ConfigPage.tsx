import React, { useState, useRef, useEffect } from 'react';
import { useConfirm } from '../lib/useConfirm';
import { fechaLocalISO } from '../lib/vencimientos';
import { Capacitor } from '@capacitor/core';
import { guardarYCompartir, avisoArchivo } from '../lib/archivos';
import { IonContent, IonPage, IonToast } from '@ionic/react';
import { useHistory } from 'react-router-dom';
import {
  MoonIcon, SunIcon, BellAlertIcon, TagIcon,
  BuildingStorefrontIcon, ArrowRightOnRectangleIcon, PrinterIcon, ClipboardDocumentCheckIcon, UserGroupIcon,
  InformationCircleIcon, ChevronRightIcon, UserCircleIcon, ArrowPathIcon,
  ArrowDownTrayIcon, ArrowUpTrayIcon, SwatchIcon, CloudIcon, BanknotesIcon, ClockIcon, CurrencyDollarIcon, ClipboardDocumentListIcon, ShoppingCartIcon, ChartBarIcon,
  DocumentChartBarIcon,
} from '@heroicons/react/24/outline';
import {
  useStore, useSincronizando, setSetting,
  DIAS_AVISO_DEFAULT, UMBRAL_AVISO, UMBRAL_URGENTE, UMBRAL_CRITICO, CATEGORIAS, EVENTO_UMBRALES,
  DESC_CRITICO, DESC_URGENTE, DESC_AVISO,
} from '../context/StoreContext';
import { COLORES_MARCA, aplicarColorMarca, guardarColorMarca, obtenerColorMarcaGuardado } from '../lib/tema';
import { aplicarEscalaFont, guardarEscalaFont, obtenerEscalaFont } from '../lib/tipografia';
import { notificacionesActivas, setNotificacionesActivas, horaNotificacion, setHoraNotificacion, sincronizarNotificaciones, permisoDeAvisos } from '../lib/notificaciones';
import { registrarPush, olvidarPush } from '../lib/push';
import { stockACSV, movimientosACSV } from '../lib/exportar';
import { useAuth, useCerrarSesion } from '../context/AuthContext';
import { useVentas } from '../ventas/context/VentasContext';
import { buscarAhora, aplicarPendiente, Resultado } from '../lib/actualizacion';
import { useEmpleado } from '../ventas/context/EmpleadoContext';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import { Field, Input, Textarea, Opciones } from '../components/ui/Input';
import Logo from '../components/ui/Logo';

import { movimientoActivo, guardarMovimiento } from '../lib/movimiento';
interface Props { onThemeToggle: () => void; isDark: boolean; }

const ConfigPage: React.FC<Props> = ({ onThemeToggle, isDark }) => {
  const { state, exportarBackup, importarBackup, estadoNube, sincronizarAhora, reintentarFallidos, lotesEnriquecidos } = useStore();
  const sincronizando = useSincronizando();
  const { comercio, miembro, esDueno, esAdminPlataforma } = useAuth();
  const cerrarSesion = useCerrarSesion();
  const confirmar = useConfirm();
  const { cajero, cerrarTurno } = useEmpleado();
  const { sincronizar: sincronizarVentas } = useVentas();
  const history = useHistory();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [colorMarca, setColorMarca] = useState(obtenerColorMarcaGuardado());
  const [escalaFont, setEscalaFont] = useState(obtenerEscalaFont());
  const [movimiento, setMovimiento] = useState(movimientoActivo);
  const [notifOn, setNotifOn] = useState(notificacionesActivas());
  const [notifHora, setNotifHora] = useState(horaNotificacion());

  const [diasAviso, setDiasAviso] = useState(DIAS_AVISO_DEFAULT().toString());
  const [uAviso, setUAviso] = useState(UMBRAL_AVISO().toString());
  const [uUrgente, setUUrgente] = useState(UMBRAL_URGENTE().toString());
  const [uCritico, setUCritico] = useState(UMBRAL_CRITICO().toString());
  const [categorias, setCategorias] = useState(CATEGORIAS().join('\n'));
  const [descCritico, setDescCritico] = useState(DESC_CRITICO().toString());
  const [descUrgente, setDescUrgente] = useState(DESC_URGENTE().toString());
  const [descAviso, setDescAviso] = useState(DESC_AVISO().toString());
  const [toast, setToast] = useState({ show: false, msg: '' });
  const [act, setAct] = useState<Resultado | null>(null);
  const [buscandoAct, setBuscandoAct] = useState(false);

  const buscarAct = async () => {
    if (!navigator.onLine) { setToast({ show: true, msg: 'Sin internet: conectate para buscar una actualización' }); return; }
    setBuscandoAct(true);
    try {
      const r = await buscarAhora();
      setAct(r);
      if (r.tipo === 'nada') setToast({ show: true, msg: `Ya tenés la última versión (${__APP_VERSION__})` });
    } catch {
      setToast({ show: true, msg: 'No se pudo buscar la actualización. Probá de nuevo en un rato.' });
    } finally { setBuscandoAct(false); }
  };

  // Lo que no se subió queda guardado en el celular: recargar no lo pierde.
  const actualizarYa = async () => {
    setBuscandoAct(true);
    if (!(await aplicarPendiente())) {
      setBuscandoAct(false);
      setToast({ show: true, msg: 'No se pudo aplicar. Cerrá y abrí la app: se actualiza sola.' });
    }
  };

  const guardar = (silencioso = false) => {
    // Solo números enteros de 0 o más: "abc" o "-5" se guardaban y rompían las cuentas de vencimiento.
    const dias = (v: string, def: string) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? String(n) : def; };
    setSetting('dias-aviso-default', dias(diasAviso, '15'));
    setSetting('umbral-aviso', dias(uAviso, '60'));
    setSetting('umbral-urgente', dias(uUrgente, '30'));
    setSetting('umbral-critico', dias(uCritico, '7'));
    const desc = (v: string, def: string) => String(Math.min(90, Number(dias(v, def)))); // más de 90 % es un error de tipeo
    setSetting('desc-critico', desc(descCritico, '40'));
    setSetting('desc-urgente', desc(descUrgente, '20'));
    setSetting('desc-aviso', desc(descAviso, '10'));
    setSetting('categorias', categorias);
    window.dispatchEvent(new Event(EVENTO_UMBRALES)); // que Inicio y Mercadería recalculen ya, sin reabrir la app
    if (!silencioso) setToast({ show: true, msg: 'Configuración guardada' });
  };
  // Se guarda sola al cambiar (antes dependía de un botón al fondo y si se salía antes se perdía).
  useEffect(() => { const t = setTimeout(() => guardar(true), 600); return () => clearTimeout(t); },
    [diasAviso, uAviso, uUrgente, uCritico, categorias, descCritico, descUrgente, descAviso]); 

  const cambiarColor = (id: string) => {
    setColorMarca(id);
    guardarColorMarca(id);
    aplicarColorMarca(id);
  };

  const cambiarEscala = (v: number) => {
    const r = Math.round(v * 100) / 100;
    setEscalaFont(r);
    aplicarEscalaFont(r);   // aplica en vivo
    guardarEscalaFont(r);   // persiste
  };

  const cambiarNotif = async (on: boolean) => {
    // Decía "activados" aunque el celular los tuviera bloqueados, y no llegaba ninguno.
    if (on && !(await permisoDeAvisos())) {
      setToast({ show: true, msg: 'El celular no deja mostrar avisos. Permitilos en Ajustes de Android → Aplicaciones → Stockly → Notificaciones.' });
      return;
    }
    setNotifOn(on);
    setNotificacionesActivas(on);
    // Los que manda el servidor también: apagados acá, seguían llegando.
    if (!on) await olvidarPush();
    else if (comercio?.id) registrarPush(comercio.id);
    sincronizarNotificaciones(lotesEnriquecidos()); // programa o cancela
    setToast({ show: true, msg: on ? 'Avisos de vencimiento activados' : 'Avisos desactivados' });
  };

  const cambiarNotifHora = (h: number) => {
    setNotifHora(h);
    setHoraNotificacion(h);
    if (notifOn) sincronizarNotificaciones(lotesEnriquecidos());
  };

  const salir = async () => {
    if (!(await confirmar('¿Cerrar sesión en este equipo?', { okText: 'Cerrar sesión' }))) return;
    // Lo que se pueda mandar se manda antes de borrar, pero sin trabar el cierre: con Wi-Fi sin salida
    // Promise.all fallaba y la sesión no se cerraba nunca.
    // Primero Mercadería: la venta de un producto recién cargado que llegaba antes que el producto iba a cuarentena.
    await Promise.race([Promise.allSettled([sincronizarAhora().finally(sincronizarVentas)]), new Promise(r => setTimeout(r, 8000))]);
    await cerrarSesion();
  };

  // Copia y planillas: en Android se abre "Compartir" (mejor en Drive o mandada por mail: fuera del celular).
  const guardarTexto = async (nombre: string, contenido: string, mime: string, queEs = 'La planilla') => {
    const msg = avisoArchivo(await guardarYCompartir(nombre, contenido, mime), queEs);
    if (msg) setToast({ show: true, msg });
  };
  const exportar = () => guardarTexto(`stockly_backup_${fechaLocalISO()}.json`, exportarBackup(), 'application/json', 'La copia');

  const fechaHoy = () => fechaLocalISO();
  const exportarStockCSV = () =>
    guardarTexto(`stockly_stock_${fechaHoy()}.csv`, stockACSV(lotesEnriquecidos()), 'text/csv');
  const exportarMovimientosCSV = () =>
    guardarTexto(`stockly_movimientos_${fechaHoy()}.csv`, movimientosACSV(state.movimientos, [...state.productos, ...state.inactivos]), 'text/csv');

  const importar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const texto = await file.text();
      // Se pregunta acá y no antes de elegir el archivo: el equipo puede bloquear el selector si viene de un diálogo.
      if (!(await confirmar('Esto AGREGA los productos, locales y mercadería de la copia a lo que ya tenés. Si ya están cargados van a quedar repetidos y el stock se duplica. ¿Seguir?',
        { peligro: true, okText: 'Sí, agregar' }))) return;
      const { ok, error } = await importarBackup(texto);
      setToast({ show: true, msg: `Listo: se agregaron ${ok} cosas de la copia${error ? ` · ${error} no se pudieron leer` : ''}` });
    } catch {
      setToast({ show: true, msg: 'No se pudo leer el archivo' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <IonPage>
      <IonContent style={{ '--background': 'var(--bg)' } as any}>
        <div className="animate-fade-in" style={{
          padding: '20px 16px calc(96px + var(--sab,env(safe-area-inset-bottom))) 16px',
          maxWidth: 640, margin: '0 auto',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
            <h1 style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-0.02em' }}>Ajustes</h1>
            <Logo size={28} />
          </div>

          {/* Herramientas — acceso directo a las pantallas más usadas (solo el dueño) */}
          {esDueno && (<>
          {/* Soporte: solo la cuenta que el servidor reconoce como admin, y nunca en el turno de un empleado */}
          {esAdminPlataforma && (
            <Button variant="primary" size="lg" fullWidth onClick={() => history.push('/soporte')} style={{ marginBottom: 16 }}>
              Panel de soporte (todos los comercios)
            </Button>
          )}
          <SectionTitle icon={<SwatchIcon width={16} height={16} />}>Herramientas</SectionTitle>
          <div className="lista-animada" style={{ borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-sm)', background: 'var(--surface)', overflow: 'hidden', marginBottom: 18 }}>
            {[
              { Icon: DocumentChartBarIcon, label: 'Resúmenes',             desc: 'Ventas y mercadería, Excel e imprimir', path: '/resumenes' },
              { Icon: ClockIcon,          label: 'Historial',               desc: 'Todo lo que entró y salió',        path: '/movimientos' },
              { Icon: CurrencyDollarIcon, label: 'Cambiar precios',         desc: 'Subir precios de a uno',           path: '/precios' },
              { Icon: ClipboardDocumentListIcon, label: 'Contar la mercadería', desc: 'Corregir lo que hay en góndola', path: '/inventario' },
              { Icon: ShoppingCartIcon,   label: 'Qué tengo que comprar',   desc: 'Lista para el proveedor',          path: '/pedido' },
              { Icon: ChartBarIcon,       label: 'Reportes y pérdidas',     desc: 'Cuánto se venció este mes',        path: '/reportes' },
              { Icon: TagIcon,            label: 'Etiquetas de precio',     desc: 'Para imprimir y pegar',            path: '/etiquetas' },
              { Icon: UserGroupIcon,      label: 'Empleados',               desc: 'Nombre y clave de cada uno',         path: '/ventas/cajeros' },
              { Icon: BuildingStorefrontIcon, label: 'Locales',             desc: 'Si tenés más de un negocio',       path: '/sucursales' },
            ].map((t, i) => (
              <button key={t.path} type="button" onClick={() => history.push(t.path)} className="pressable"
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, minHeight: 64, padding: '12px 16px', border: 'none', borderTop: i ? '1px solid var(--border)' : 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', color: 'var(--text)' }}>
                <t.Icon width={26} height={26} style={{ color: 'var(--marca-texto)', flexShrink: 0 }} />
                <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 16, fontWeight: 600 }}>{t.label}</span>
                  <span style={{ fontSize: 16, color: 'var(--text-2)' }}>{t.desc}</span>
                </span>
              </button>
            ))}
          </div>
          </>)}

          {/* Cuenta */}
          <Card padding="md" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{
                width: 48, height: 48, borderRadius: 'var(--radius-md)',
                background: 'var(--brand-50)', color: 'var(--marca-texto)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <UserCircleIcon width={28} height={28} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{comercio?.nombre || 'Mi comercio'}</div>
                <div style={{ fontSize: 16, color: 'var(--text-2)' }}>
                  {cajero && !cajero.admin
                    ? `${cajero.nombre} · Empleado en turno`
                    : `${miembro?.nombre ?? ''} · ${miembro?.rol === 'dueno' ? 'Dueño' : 'Empleado'}`}
                </div>
                {comercio?.plan === 'trial' && (
                  <div style={{ fontSize: 16, color: 'var(--level-urgente-fg)', fontWeight: 700, marginTop: 2 }}>
                    Período de prueba
                  </div>
                )}
              </div>
            </div>
          </Card>

          {/* Stats */}
          {esDueno && (
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={<InformationCircleIcon width={16} height={16} />}>Resumen</SectionTitle>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginTop: 8 }}>
              <Stat label="Productos" value={state.productos.length} />
              <Stat label="Compras" value={state.lotes.length} />
              <Stat label="Locales" value={state.sucursales.filter(s => s.activa !== false).length} />
              <Stat label="Registros" value={state.movimientos.length} />
            </div>
          </Card>
          )}

          {/* Apariencia */}
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={isDark ? <MoonIcon width={16} height={16} /> : <SunIcon width={16} height={16} />}>
              Apariencia
            </SectionTitle>
            <button type="button" onClick={onThemeToggle} style={rowBtn}>
              <span>{isDark ? 'Tema oscuro' : 'Tema claro'}</span>
              <span style={{ color: 'var(--text-3)', fontSize: 16 }}>Cambiar</span>
            </button>

            {/* Selector de color de marca */}
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <SwatchIcon width={16} height={16} style={{ color: 'var(--text-2)' }} />
                <span style={{ fontSize: 16, fontWeight: 600 }}>Color de la app</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                {COLORES_MARCA.map(c => {
                  const seleccionado = c.id === colorMarca;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => cambiarColor(c.id)} aria-pressed={seleccionado}
                      style={{
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                        background: 'none', border: 'none', cursor: 'pointer', padding: 4,
                        fontFamily: 'inherit',
                      }}
                    >
                      <span style={{
                        width: 40, height: 40, borderRadius: '50%',
                        background: `linear-gradient(145deg, ${c.tonos[0]}, ${c.tonos[2]})`,
                        boxShadow: seleccionado ? `0 0 0 3px var(--surface), 0 0 0 5px ${c.tonos[1]}` : 'none',
                        transition: 'all 150ms',
                      }} />
                      <span style={{ fontSize: 16, color: seleccionado ? 'var(--text)' : 'var(--text-3)', fontWeight: seleccionado ? 600 : 400 }}>
                        {c.nombre}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tamaño de texto: opciones grandes (un deslizador es difícil con dedos grandes o temblor) */}
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>Tamaño de letra</div>
              <Opciones etiqueta="Tamaño de letra" columnas={3}
                valor={escalaFont < 1.07 ? '1' : escalaFont < 1.22 ? '1.15' : '1.3'}
                onChange={v => cambiarEscala(Number(v))}
                opciones={[{ valor: '1', etiqueta: 'Normal' }, { valor: '1.15', etiqueta: 'Grande' }, { valor: '1.3', etiqueta: 'Muy grande' }]} />
            </div>

            {/* Animaciones: además de "Quitar animaciones" de Android */}
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>Animaciones</div>
              <Opciones etiqueta="Animaciones" columnas={2} valor={movimiento ? 'si' : 'no'}
                onChange={v => { guardarMovimiento(v === 'si'); setMovimiento(v === 'si'); }}
                opciones={[{ valor: 'si', etiqueta: 'Sí' }, { valor: 'no', etiqueta: 'No' }]} />
            </div>
          </Card>

          {/* Configuración del comercio: solo el dueño (un empleado en turno no la ve ni la cambia) */}
          {esDueno && (<>
          {/* Estado de la nube (diagnóstico) */}
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={<CloudIcon width={16} height={16} />}>
              Sincronización
            </SectionTitle>
            <div style={{ fontSize: 16, color: 'var(--text-2)', lineHeight: 1.7 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Conexión a la nube</span>
                <span style={{ fontWeight: 600, color: estadoNube.configurado ? 'var(--level-ok-fg)' : 'var(--level-vencido-fg)' }}>
                  {estadoNube.configurado ? 'Configurada' : 'NO configurada'}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Cambios sin subir</span>
                <span style={{ fontWeight: 600 }}>{state.pendientesSync}</span>
              </div>
              {state.bloqueadosSync > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--level-vencido-fg)' }}>No sincronizados</span>
                  <span style={{ fontWeight: 700, color: 'var(--level-vencido-fg)' }}>{state.bloqueadosSync}</span>
                </div>
              )}
              {estadoNube.ultimaSyncOk && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Última vez que se subió todo</span>
                  <span style={{ fontWeight: 600 }}>{new Date(estadoNube.ultimaSyncOk).toLocaleString('es-AR')}</span>
                </div>
              )}
              {estadoNube.ultimoError && (
                <div style={{ marginTop: 8, padding: 10, borderRadius: 8, background: 'var(--level-vencido-bg)', color: 'var(--level-vencido-fg)', fontSize: 16 }}>
                  Hubo un problema al guardar en la nube. Lo que cargaste quedó guardado en este equipo y se manda solo.
                </div>
              )}
            </div>
            <button type="button" disabled={sincronizando}
              onClick={() => navigator.onLine ? sincronizarAhora() : setToast({ show: true, msg: 'Sin internet. Lo que cargaste está guardado y se manda solo cuando vuelva.' })} style={{ ...rowBtn, marginTop: 12, opacity: sincronizando ? 0.5 : 1 }}>
              <span>{sincronizando ? 'Sincronizando...' : 'Sincronizar ahora'}</span>
              <span style={{ color: 'var(--marca-texto)', fontSize: 16 }}>↻</span>
            </button>
            {state.bloqueadosSync > 0 && (
              <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: 'var(--level-vencido-bg)' }}>
                <div style={{ fontSize: 16, color: 'var(--level-vencido-fg)', marginBottom: 8 }}>
                  Hay {state.bloqueadosSync} cambio{state.bloqueadosSync > 1 ? 's' : ''} que no se pudo sincronizar. No se perdieron: tocá para reintentar.
                </div>
                <Button variant="secondary" size="md" fullWidth onClick={reintentarFallidos} disabled={sincronizando}>
                  Reintentar no sincronizados
                </Button>
              </div>
            )}
          </Card>

          {/* Actualización: solo en la app instalada (en el navegador siempre está la última) */}
          {Capacitor.isNativePlatform() && (
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={<ArrowPathIcon width={16} height={16} />}>Actualización</SectionTitle>
            <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 12px' }}>Versión instalada: {__APP_VERSION__}</p>
            {act?.tipo === 'web' ? (<>
              <Button variant="primary" size="lg" fullWidth onClick={actualizarYa} disabled={buscandoAct}>
                Actualizar ahora a la {act.version}
              </Button>
              <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '8px 0 0' }}>La app se vuelve a abrir sola. No se pierde nada.</p>
            </>) : act?.tipo === 'apk' ? (<>
              <Button variant="primary" size="lg" fullWidth onClick={() => { window.location.href = act.url; }}>
                Bajar la versión {act.version}
              </Button>
              {/* Paso a paso: instalar un archivo bajado no es algo que se haga seguido. */}
              <ol style={{ fontSize: 16, color: 'var(--text-2)', margin: '10px 0 0', paddingLeft: 22, lineHeight: 1.6 }}>
                <li>Tocá el botón y esperá que termine de bajar.</li>
                <li>Abrí el aviso de descarga (arriba, deslizando hacia abajo) y tocá el archivo de Stockly.</li>
                <li>Si el celular pregunta, tocá "Configuración" y permití instalar desde esa app.</li>
                <li>Tocá "Instalar". Se pone encima de la que tenés: no se pierde nada.</li>
              </ol>
            </>) : (
              <Button variant="secondary" size="lg" fullWidth onClick={buscarAct} disabled={buscandoAct}>
                {buscandoAct ? 'Buscando…' : 'Buscar actualización'}
              </Button>
            )}
          </Card>
          )}

          {/* Notificaciones */}
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={<BellAlertIcon width={16} height={16} />}>Avisos de vencimiento</SectionTitle>
            <button type="button" role="switch" aria-checked={notifOn} onClick={() => cambiarNotif(!notifOn)} style={rowBtn}>
              <span>Notificarme productos por vencer</span>
              {/* interruptor: el lector de pantalla dice "activado / desactivado" */}
              <span aria-hidden="true" style={{
                width: 52, height: 30, borderRadius: 999, padding: 3, flexShrink: 0,
                background: notifOn ? 'var(--brand-500)' : 'var(--border-strong)',
                display: 'inline-flex', alignItems: 'center',
                justifyContent: notifOn ? 'flex-end' : 'flex-start', transition: 'all 160ms',
              }}>
                <span style={{ width: 24, height: 24, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.3)' }} />
              </span>
            </button>
            {notifOn && (
              <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>¿A qué hora te avisamos?</div>
                <Opciones etiqueta="Hora del aviso" columnas={4} valor={String(notifHora)}
                  onChange={v => cambiarNotifHora(parseInt(v, 10))}
                  opciones={[7, 8, 9, 10, 11, 12, 18, 19, 20, 21].map(h => ({ valor: String(h), etiqueta: `${h} hs` }))} />
                
              </div>
            )}
            <p style={{ marginTop: 12, fontSize: 16, color: 'var(--text-3)', lineHeight: 1.5 }}>
              Aviso diario en tu celular con los productos vencidos o por vencer. Funciona sin internet.
            </p>
          </Card>

          {/* Umbrales */}
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={<BellAlertIcon width={16} height={16} />}>Niveles de alerta</SectionTitle>
            <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 12px' }}>
              ¿Con cuántos días de anticipación te aviso en cada color?
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <UmbralField nivel="aviso" label="Aviso" value={uAviso} onChange={setUAviso} />
              <UmbralField nivel="urgente" label="Urgente" value={uUrgente} onChange={setUUrgente} />
              <UmbralField nivel="critico" label="Crítico" value={uCritico} onChange={setUCritico} />
            </div>
            <Field label="Avisarme antes de que venza (días, para productos nuevos)">
              <Input value={diasAviso} onChange={e => setDiasAviso(e.target.value)} inputMode="numeric" />
            </Field>
          </Card>

          {/* Descuentos por vencimiento */}
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={<BanknotesIcon width={16} height={16} />}>Descuentos para lo que está por vencer</SectionTitle>
            <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 12px' }}>
              Descuento (%) sugerido para rematar lo que está por vencer, según cuánto le falte. Poné 0 para no sugerir ninguno.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <DescField nivel="critico" label="Crítico" value={descCritico} onChange={setDescCritico} />
              <DescField nivel="urgente" label="Urgente" value={descUrgente} onChange={setDescUrgente} />
              <DescField nivel="aviso" label="Aviso" value={descAviso} onChange={setDescAviso} />
            </div>
          </Card>

          {/* Categorías */}
          <Card padding="md" style={{ marginBottom: 12 }}>
            <SectionTitle icon={<TagIcon width={16} height={16} />}>Categorías</SectionTitle>
            <Field hint="Una por línea">
              <Textarea value={categorias} onChange={e => setCategorias(e.target.value)} rows={6} />
            </Field>
          </Card>

          <p style={{ fontSize: 16, color: 'var(--text-2)', margin: '0 0 12px', textAlign: 'center' }}>Los cambios se guardan solos.</p>
          </>)}

          {/* Backup (solo dueño: tiene precios, y la importación crea productos) */}
          {esDueno && (
          <Card padding="none" style={{ marginBottom: 12, overflow: 'hidden' }}>
            <button type="button" onClick={exportarStockCSV} style={linkRow}>
              <span style={{ color: 'var(--marca-texto)' }}><ArrowDownTrayIcon width={18} height={18} /></span>
              <span style={{ flex: 1, textAlign: 'left' }}>Planilla de la mercadería (para Excel)</span>
              <ChevronRightIcon width={16} height={16} style={{ color: 'var(--text-3)' }} />
            </button>
            <div style={{ height: 1, background: 'var(--border)' }} />
            <button type="button" onClick={exportarMovimientosCSV} style={linkRow}>
              <span style={{ color: 'var(--marca-texto)' }}><ArrowDownTrayIcon width={18} height={18} /></span>
              <span style={{ flex: 1, textAlign: 'left' }}>Planilla del historial (para Excel)</span>
              <ChevronRightIcon width={16} height={16} style={{ color: 'var(--text-3)' }} />
            </button>
            <div style={{ height: 1, background: 'var(--border)' }} />
            <button type="button" onClick={exportar} style={linkRow}>
              <span style={{ color: 'var(--marca-texto)' }}><ArrowDownTrayIcon width={18} height={18} /></span>
              <span style={{ flex: 1, textAlign: 'left' }}>Guardar una copia de todo</span>
              <ChevronRightIcon width={16} height={16} style={{ color: 'var(--text-3)' }} />
            </button>
            <div style={{ height: 1, background: 'var(--border)' }} />
            <button type="button" onClick={() => fileInputRef.current?.click()} style={linkRow}>
              <span style={{ color: 'var(--marca-texto)' }}><ArrowUpTrayIcon width={18} height={18} /></span>
              <span style={{ flex: 1, textAlign: 'left' }}>Recuperar desde una copia</span>
              <ChevronRightIcon width={16} height={16} style={{ color: 'var(--text-3)' }} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={importar}
              style={{ display: 'none' }}
            />
          </Card>
          )}

          {/* (Sucursales, Empleados, Inventario y Etiquetas ahora están en la
              grilla "Herramientas" de arriba.) */}

          {/* Turno con PIN: al terminarlo, la tablet vuelve a "¿Quién va a atender?" */}
          {cajero && (
            <Button variant="secondary" size="md" fullWidth onClick={() => cerrarTurno()} style={{ marginBottom: 8 }}
              icon={<ArrowRightOnRectangleIcon width={18} height={18} />}>
              Terminar mi turno ({cajero.nombre})
            </Button>
          )}

          {/* Cerrar sesión: no para cajeros (dejaría la tablet del local sin la cuenta del dueño) */}
          {!(cajero && !cajero.admin) && (
          <Button variant="ghost" size="md" fullWidth onClick={salir}
            icon={<ArrowRightOnRectangleIcon width={18} height={18} />}
            style={{ color: 'var(--danger)' }}>
            Cerrar sesión
          </Button>
          )}

          <p style={{ textAlign: 'center', fontSize: 16, color: 'var(--text-3)', marginTop: 20 }}>
            Stockly v{__APP_VERSION__} · Datos en la nube
          </p>
        </div>

        <IonToast isOpen={toast.show} message={toast.msg} duration={4500}
          onDidDismiss={() => setToast({ show: false, msg: '' })} />
      </IonContent>
    </IonPage>
  );
};

const SectionTitle: React.FC<{ icon: React.ReactNode; children: React.ReactNode }> = ({ icon, children }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
    <span style={{ color: 'var(--marca-texto)', display: 'flex' }}>{icon}</span>
    <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{children}</span>
  </div>
);
const Stat: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div style={{ textAlign: 'center' }}>
    <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 800, letterSpacing: '-0.02em' }}>{value}</div>
    <div style={{ fontSize: 16, color: 'var(--text-2)', }}>{label}</div>
  </div>
);
const UmbralField: React.FC<{ nivel: string; label: string; value: string; onChange: (v: string) => void }> =
  ({ nivel, label, value, onChange }) => (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6 }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: `var(--level-${nivel}-fg)` }} />
        <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-2)' }}>{label}</span>
      </div>
      <Input value={value} onChange={e => onChange(e.target.value)} inputMode="numeric" />
      <p style={{ fontSize: 16, color: 'var(--text-3)', margin: '4px 0 0', textAlign: 'center' }}>días</p>
    </div>
  );
const DescField: React.FC<{ nivel: string; label: string; value: string; onChange: (v: string) => void }> =
  ({ nivel, label, value, onChange }) => (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6 }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: `var(--level-${nivel}-fg)` }} />
        <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-2)' }}>{label}</span>
      </div>
      <Input value={value} onChange={e => onChange(e.target.value)} inputMode="numeric" />
      <p style={{ fontSize: 16, color: 'var(--text-3)', margin: '4px 0 0', textAlign: 'center' }}>% desc.</p>
    </div>
  );
const rowBtn: React.CSSProperties = {
  width: '100%', padding: '12px 0', minHeight: 48, background: 'none', border: 'none', gap: 12, textAlign: 'left',
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  cursor: 'pointer', color: 'var(--text)', fontFamily: 'inherit', fontSize: 16, fontWeight: 500,
};
const linkRow: React.CSSProperties = {
  width: '100%', padding: 16, background: 'none', border: 'none',
  display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', textAlign: 'left',
  color: 'var(--text)', fontFamily: 'inherit', fontSize: 16, fontWeight: 500,
};

export default ConfigPage;
