import React, { useState, useEffect, lazy, Suspense } from 'react';
import { IonApp, IonPage, IonRouterOutlet, setupIonicReact } from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { Route, Redirect } from 'react-router-dom';

// Páginas con code-splitting: cada una se descarga bajo demanda (chunk aparte),
// así el arranque de la app es más liviano y rápido.
const DashboardPage   = lazy(() => import('./pages/DashboardPage'));
const StockPage       = lazy(() => import('./pages/StockPage'));
const ProductoPage    = lazy(() => import('./pages/ProductoPage'));
const LotePage        = lazy(() => import('./pages/LotePage'));
const MovimientosPage = lazy(() => import('./pages/MovimientosPage'));
const ReportesPage    = lazy(() => import('./pages/ReportesPage'));
const SucursalesPage  = lazy(() => import('./pages/SucursalesPage'));
const EtiquetasPage   = lazy(() => import('./pages/EtiquetasPage'));
const InventarioPage  = lazy(() => import('./pages/InventarioPage'));
const PreciosPage     = lazy(() => import('./pages/PreciosPage'));
const SoportePage     = lazy(() => import('./pages/SoportePage'));
const PedidoPage      = lazy(() => import('./pages/PedidoPage'));
const ConfigPage      = lazy(() => import('./pages/ConfigPage'));
const AuthPage        = lazy(() => import('./pages/AuthPage'));
// Ventas (antes una app aparte): mismas cuentas, mismo stock.
const VentaPage           = lazy(() => import('./ventas/pages/VentaPage'));
const VentasMasPage       = lazy(() => import('./ventas/pages/MasPage'));
const ResumenesPage       = lazy(() => import('./pages/ResumenesPage'));
const CierrePage          = lazy(() => import('./ventas/pages/CierrePage'));
const HistorialVentasPage = lazy(() => import('./ventas/pages/HistorialPage'));
const CajerosPage         = lazy(() => import('./ventas/pages/CajerosPage'));
const EstadisticasPage    = lazy(() => import('./ventas/pages/EstadisticasPage'));
const PromosPage          = lazy(() => import('./ventas/pages/PromosPage'));
const CajeroCierrePage    = lazy(() => import('./ventas/pages/CajeroCierrePage'));
const CerrarDiaPage       = lazy(() => import('./ventas/pages/CerrarDiaPage'));
const CajaTurnoPage       = lazy(() => import('./ventas/pages/CajaTurnoPage'));
import TabBar from './components/TabBar';
import Onboarding from './components/Onboarding';
import Logo from './components/ui/Logo';
import PlanBloqueado from './components/PlanBloqueado';
import { evaluarPlan, EstadoPlan } from './lib/plan';
import { registrarPush } from './lib/push';
import { notificacionesActivas } from './lib/notificaciones';
import { transicionPagina, toastEntra, toastSale, alertEntra, alertSale } from './lib/animaciones';

import { AuthProvider, useAuth, useCerrarSesion } from './context/AuthContext';
import { StoreProvider, getSetting, setSetting } from './context/StoreContext';
import { supabase, supabaseConfigurado } from './lib/supabase';
import { VentasProvider } from './ventas/context/VentasContext';
import { OwnerProvider, useOwner } from './ventas/context/OwnerContext';
import { EmpleadoProvider, useEmpleado } from './ventas/context/EmpleadoContext';
import OwnerGuard from './ventas/components/OwnerGuard';
import TurnoGate from './ventas/components/TurnoGate';
import CajeroGate from './ventas/components/CajeroGate';
import OnboardingVentas from './ventas/components/OnboardingVentas';
import { OfertaHuellaPendiente } from './ventas/lib/useHuella';

import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
// Las utilidades de Ionic (ion-padding, ion-text-center, flex, display…) no se usan en ningún lado: eran 27 KB de CSS
// que se leían en cada arranque.
// Fuentes self-hosted (offline-first: no dependen de Google Fonts ni suman
// round-trip de red al arranque). Variable = un archivo cubre todos los pesos.
// Nunito: redondeada y clara en tamaños grandes (diseño "Tacto").
import '@fontsource-variable/nunito';
import './theme/variables.css';
import './theme/motion.css';
import './ventas/ventas.css';

setupIonicReact({
  // Todo se mueve suave: pantallas, avisos y diálogos (ver lib/animaciones.ts).
  navAnimation: transicionPagina,
  toastEnter: toastEntra, toastLeave: toastSale,
  alertEnter: alertEntra, alertLeave: alertSale,
});

// Pantalla de ventas: turno de cajero + (opcional) PIN del dueño.
const enVentas = (pagina: React.ReactNode, tituloDueno?: string) => (
  <IonPage>
    <Suspense fallback={<CargandoPagina />}>
      <TurnoGate>{tituloDueno ? <OwnerGuard titulo={tituloDueno}>{pagina}</OwnerGuard> : pagina}</TurnoGate>
    </Suspense>
  </IonPage>
);

// Celular del dueño + tablet del local con la misma cuenta: si hay empleados con PIN,
// nadie usa la app sin iniciar su turno (el dueño entra con su PIN o huella). Necesita
// el PIN del dueño (si no, no tendría cómo entrar). Sin internet TAMBIÉN se pide: antes se
// salteaba con modo avión y quedaba todo lo del dueño a la vista. Sin claves guardadas se
// puede atender "sin turno" (solo vender), desde la misma pantalla.
const ConTurno: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { cajero, hayEmpleados, cargando } = useEmpleado();
  const { hasPin, loading: cargandoPin } = useOwner();
  // Mientras no se sabe si hay que pedir turno, no se muestra nada (antes se veía todo como dueño).
  if (cargando || (cargandoPin && !hasPin)) return <IonPage><Cargando /></IonPage>;
  if (hayEmpleados && hasPin && !cajero) return <IonPage><CajeroGate /></IonPage>;
  return <>{children}</>;
};

// ─── App autenticada (con datos) ──────────────────────────────────────────
const AppAutenticada: React.FC<{ isDark: boolean; onThemeToggle: () => void; estadoPlan: EstadoPlan }> = ({ isDark, onThemeToggle, estadoPlan }) => {
  const [showOnboarding, setShowOnboarding] = useState(false);
  const { comercio, esDueno } = useAuth();
  // El empleado en turno solo cobra (Vender) y cambia la vista (Ajustes): lo demás es del dueño.
  const soloDueno = (pagina: React.ReactNode) => esDueno ? <Suspense fallback={<CargandoPagina />}>{pagina}</Suspense> : <Redirect to="/ventas" />;

  // Tutorial solo para comercios VACÍOS: si la cuenta ya tiene productos
  // (usuario existente en un dispositivo nuevo), va directo al stock.
  useEffect(() => {
    if (getSetting('onboarding-visto', '') === 'si') return;
    // Recién logueado el comercio todavía no llegó: decidir antes mostraba el tutorial a todos.
    if (!comercio?.id) return;
    (async () => {
      try {
        if (navigator.onLine) {
          const { data } = await supabase.from('productos')
            .select('id').eq('comercio_id', comercio.id).limit(1);
          if ((data?.length ?? 0) > 0) {
            setSetting('onboarding-visto', 'si');
            return;
          }
        }
      } catch { /* sin red: mostramos el tutorial igual */ }
      setShowOnboarding(true);
    })();
  }, [comercio?.id]);

  // Registrar push (FCM) una vez que hay comercio. No-op en web.
  useEffect(() => {
    if (comercio?.id && notificacionesActivas()) registrarPush(comercio.id);
  }, [comercio?.id]);

  const completar = () => { setSetting('onboarding-visto', 'si'); setShowOnboarding(false); };

  return (
    <StoreProvider>
      {showOnboarding && <Onboarding onComplete={completar} />}
      {estadoPlan.tipo === 'trial' && estadoPlan.diasRestantes !== undefined && estadoPlan.diasRestantes <= 5 && (
        <div className="anim-bajar" style={{
          position: 'fixed', top: 'env(safe-area-inset-top)', left: 0, right: 0,
          zIndex: 500, background: 'var(--level-urgente-bg)', color: 'var(--level-urgente-fg)',
          height: 40, lineHeight: '40px', fontSize: 16, fontWeight: 600, textAlign: 'center',
        }}>
          {/* Las pantallas empiezan debajo: encima, tapaba el botón de volver. */}
          <style>{'ion-router-outlet#main { top: 40px; }'}</style>
          {estadoPlan.diasRestantes <= 0
            ? 'Tu prueba vence hoy'
            : `Te ${estadoPlan.diasRestantes === 1 ? 'queda' : 'quedan'} ${estadoPlan.diasRestantes} ${estadoPlan.diasRestantes === 1 ? 'día' : 'días'} de prueba`}
        </div>
      )}
      <VentasProvider>
      <OwnerProvider>
      <EmpleadoProvider>
      <ConTurno>
      <IonReactRouter>
        <IonRouterOutlet id="main">
          <Route path="/dashboard" exact>{soloDueno(<DashboardPage />)}</Route>
          <Route path="/stock" exact>{soloDueno(<StockPage />)}</Route>
          <Route path="/producto/:id" exact>{soloDueno(<ProductoPage />)}</Route>
          <Route path="/lote/:id" exact>{soloDueno(<LotePage />)}</Route>
          <Route path="/movimientos" exact>{soloDueno(<MovimientosPage />)}</Route>
          <Route path="/reportes" exact>{soloDueno(<ReportesPage />)}</Route>
          <Route path="/sucursales" exact>{soloDueno(<SucursalesPage />)}</Route>
          <Route path="/etiquetas" exact>{soloDueno(<EtiquetasPage />)}</Route>
          <Route path="/inventario" exact>{soloDueno(<InventarioPage />)}</Route>
          <Route path="/precios" exact>{soloDueno(<PreciosPage />)}</Route>
          <Route path="/soporte" exact>{soloDueno(<SoportePage />)}</Route>
          <Route path="/pedido" exact>{soloDueno(<PedidoPage />)}</Route>
          <Route path="/config" exact><Suspense fallback={<CargandoPagina />}><ConfigPage onThemeToggle={onThemeToggle} isDark={isDark} /></Suspense></Route>
          <Route path="/ventas" exact>{enVentas(<><VentaPage /><OnboardingVentas /></>)}</Route>
          <Route path="/ventas/mas" exact>{enVentas(<VentasMasPage />)}</Route>
          <Route path="/resumenes" exact>{enVentas(<ResumenesPage />, 'Resúmenes')}</Route>
          <Route path="/ventas/caja" exact>{enVentas(<CierrePage />, 'Caja')}</Route>
          <Route path="/ventas/historial" exact>{enVentas(<HistorialVentasPage />, 'Ventas anteriores')}</Route>
          <Route path="/ventas/cajeros" exact>{enVentas(<CajerosPage />, 'Empleados')}</Route>
          <Route path="/ventas/estadisticas" exact>{enVentas(<EstadisticasPage />, 'Lo más vendido')}</Route>
          <Route path="/ventas/ofertas" exact>{enVentas(<PromosPage />, 'Ofertas')}</Route>
          <Route path="/ventas/cerrar-caja" exact>{enVentas(<CajeroCierrePage />)}</Route>
          <Route path="/ventas/cerrar-dia" exact>{enVentas(<CerrarDiaPage />, 'Cerrar el día')}</Route>
          <Route path="/ventas/caja-turno" exact>{enVentas(<CajaTurnoPage />)}</Route>
          <Route path="/" exact><Redirect to="/dashboard" /></Route>
        </IonRouterOutlet>
        <TabBar />
      </IonReactRouter>
      </ConTurno>
      <OfertaHuellaPendiente />
      </EmpleadoProvider>
      </OwnerProvider>
      </VentasProvider>
    </StoreProvider>
  );
};

// ─── Pantalla de carga ──────────────────────────────────────────────────────
// Al pasar a una pantalla que todavía no se abrió: casi siempre llega antes de 300 ms, y el logo a pantalla completa
// aparecía un instante y parecía que la app se reiniciaba. Si tarda más, recién ahí se muestra.
const CargandoPagina: React.FC = () => {
  const [ver, setVer] = useState(false);
  useEffect(() => { const t = setTimeout(() => setVer(true), 300); return () => clearTimeout(t); }, []);
  return ver ? <Cargando /> : null;
};

const Cargando: React.FC = () => (
  <div style={{
    position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center', gap: 16, background: 'var(--bg)',
  }}>
    <Logo size={56} />
    <div style={{
      width: 24, height: 24, border: '3px solid var(--surface-3)',
      borderTopColor: 'var(--brand-500)', borderRadius: '50%',
      animation: 'spin 0.7s linear infinite',
    }} />
  </div>
);

// ─── Router de auth ───────────────────────────────────────────────────────
const Router: React.FC<{ isDark: boolean; onThemeToggle: () => void }> = ({ isDark, onThemeToggle }) => {
  const { session, cargando, comercio, recargarComercio } = useAuth();
  const cerrarSesion = useCerrarSesion();

  if (cargando) return <Cargando />;
  if (!session) {
    return (
      <IonReactRouter>
        <IonRouterOutlet>
          <Route><Suspense fallback={<Cargando />}><AuthPage /></Suspense></Route>
        </IonRouterOutlet>
      </IonReactRouter>
    );
  }

  // Control de plan: si el trial venció o la cuenta está suspendida, bloquear
  const estadoPlan = evaluarPlan(comercio);
  if (!estadoPlan.activo) {
    return (
      <PlanBloqueado
        estado={estadoPlan}
        onReintentar={recargarComercio}
        onCerrarSesion={cerrarSesion}
      />
    );
  }

  return <AppAutenticada isDark={isDark} onThemeToggle={onThemeToggle} estadoPlan={estadoPlan} />;
};

// ─── Error si falta configuración ─────────────────────────────────────────
const SinConfig: React.FC = () => (
  <div style={{ padding: 32, maxWidth: 480, margin: '40px auto', textAlign: 'center' }}>
    <Logo size={48} />
    <h1 style={{ fontSize: 20, fontWeight: 700, marginTop: 16 }}>Falta configurar Supabase</h1>
    <p style={{ color: 'var(--text-2)', fontSize: 16, marginTop: 8, lineHeight: 1.6 }}>
      Creá un archivo <code>.env</code> en la raíz del proyecto con tus claves de Supabase.
      Mirá las instrucciones en <code>supabase/SETUP.md</code>.
    </p>
  </div>
);

const App: React.FC = () => {
  const [isDark, setDark] = useState(false);

  useEffect(() => {
    const saved = getSetting('theme', '');
    const dark = saved === 'dark'; // claro por defecto: más legible; el oscuro se elige en Ajustes
    setDark(dark);
    document.documentElement.classList.toggle('dark', dark);
  }, []);

  const onThemeToggle = () => {
    const next = !isDark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    setSetting('theme', next ? 'dark' : 'light');
  };

  if (!supabaseConfigurado) {
    return <IonApp className={isDark ? 'dark' : ''}><SinConfig /></IonApp>;
  }

  return (
    <IonApp className={isDark ? 'dark' : ''}>
      <AuthProvider>
        <Router isDark={isDark} onThemeToggle={onThemeToggle} />
      </AuthProvider>
    </IonApp>
  );
};

export default App;
