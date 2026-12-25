import React, { useEffect, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  HomeIcon, CubeIcon, PlusIcon, Cog6ToothIcon, ShoppingCartIcon,
} from '@heroicons/react/24/outline';
import {
  HomeIcon as HomeSolid,
  CubeIcon as CubeSolid,
  Cog6ToothIcon as CogSolid,
  ShoppingCartIcon as CartSolid,
} from '@heroicons/react/24/solid';

interface TabConfig {
  path: string;
  Icon: React.ComponentType<{ width?: number; height?: number; style?: React.CSSProperties }>;
  IconActive: React.ComponentType<{ width?: number; height?: number; style?: React.CSSProperties }>;
  label: string;
  fab?: boolean;
  ancho: number; // fr, según lo que mide cada palabra: con letra Muy grande en 360 dp entran justo
  empleado?: boolean; // la ve también un empleado en turno
}

const TABS: TabConfig[] = [
  { path: '/dashboard',   Icon: HomeIcon,    IconActive: HomeSolid,  label: 'Inicio', ancho: 0.72 },
  { path: '/ventas',      Icon: ShoppingCartIcon, IconActive: CartSolid, label: 'Vender', ancho: 0.96, empleado: true },
  { path: '/lote/nuevo',  Icon: PlusIcon,    IconActive: PlusIcon,   label: 'Cargar', fab: true, ancho: 0.92 },
  { path: '/stock',       Icon: CubeIcon,    IconActive: CubeSolid,  label: 'Mercadería', ancho: 1.48 },
  // Historial se abre desde Ajustes; la caja, desde Vender.
  { path: '/config',      Icon: Cog6ToothIcon, IconActive: CogSolid, label: 'Ajustes', ancho: 1.04, empleado: true },
];

const estaActiva = (t: TabConfig, ruta: string) =>
  t.fab ? ruta.includes('/nuevo') : ruta === t.path || (t.path !== '/dashboard' && ruta.startsWith(t.path));

// Barra flotante "Tacto": una píldora se desliza hasta la pestaña elegida.
const TabBar: React.FC = () => {
  const history = useHistory();
  const location = useLocation();
  const { esDueno } = useAuth();
  const tabs = esDueno ? TABS : TABS.filter(t => t.empleado);
  const total = tabs.reduce((a, t) => a + t.ancho, 0);
  const desde = (i: number) => tabs.slice(0, i).reduce((a, t) => a + t.ancho, 0) / total;
  const activa = tabs.findIndex(t => estaActiva(t, location.pathname));
  // Tablet acostada (o pantalla ancha): la barra va al costado. Abajo tapaba parte de lo que se lee y a lo
  // ancho sobra lugar; es lo que pide Android para pantallas anchas. Mismo corte que las dos columnas de Vender.
  const [lateral, setLateral] = useState(() => matchMedia('(min-width: 900px)').matches);
  useEffect(() => {
    const mq = matchMedia('(min-width: 900px)');
    const f = () => setLateral(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);

  return (
    <nav aria-label="Secciones" style={lateral ? {
      position: 'fixed', left: 'calc(10px + env(safe-area-inset-left))', top: '50%', transform: 'translateY(-50%)',
      width: 96, padding: 4, zIndex: 100,
      display: 'grid', gridTemplateRows: `repeat(${tabs.length}, 72px)`,
      background: 'var(--surface)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-lg)',
    } : {
      // En tablet no se estira de punta a punta: ancho máximo y centrada.
      position: 'fixed', left: 0, right: 0, margin: '0 auto', width: 'calc(100% - 12px)', maxWidth: 640,
      bottom: 'calc(10px + var(--sab,env(safe-area-inset-bottom)))',
      height: 72, padding: 4, zIndex: 100, // con letra Muy grande se cortaba "Mercadería": cada píxel cuenta
      display: 'grid', gridTemplateColumns: tabs.map(t => `minmax(0, ${t.ancho}fr)`).join(' '),
      background: 'var(--surface)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-lg)',
    }}>
      {/* Con la barra al costado, las pantallas empiezan a su derecha. */}
      {lateral && <style>{'ion-router-outlet#main { left: calc(116px + env(safe-area-inset-left)); }'}</style>}
      <span aria-hidden="true" style={{
        position: 'absolute',
        ...(lateral
          ? { left: 4, right: 4, top: `calc(4px + 72px * ${Math.max(activa, 0)})`, height: 72 }
          : { top: 4, bottom: 4,
              left: `calc(4px + (100% - 8px) * ${desde(Math.max(activa, 0))})`,
              width: `calc((100% - 8px) * ${tabs[Math.max(activa, 0)].ancho / total})` }),
        // Lo elegido se marca por luminosidad (azul lleno, texto blanco), no por un tinte
        // pálido: a los mayores los tonos claros parecidos se les confunden.
        borderRadius: 20, background: 'var(--boton-marca)', boxShadow: 'var(--relieve), 0 2px 0 var(--boton-base)',
        opacity: activa < 0 || tabs[activa]?.fab ? 0 : 1,
        transition: 'left var(--mov-base) var(--ease-salida), top var(--mov-base) var(--ease-salida), width var(--mov-base) var(--ease-salida), opacity var(--mov-rapido) ease',
      }} />
      {tabs.map(t => {
        const active = estaActiva(t, location.pathname);
        const Ico = active ? t.IconActive : t.Icon;
        return (
          <button
            key={t.path}
            type="button"
            // Tocar la pestaña en la que ya estás no suma otro "atrás" que no hace nada.
            // "Cargar" siempre empieza de cero (aunque estés a mitad de una carga o en "Listo").
            onClick={() => { if (t.fab) history.push(`${t.path}?t=${Date.now()}`); else if (location.pathname !== t.path) history.push(t.path); }}
            aria-current={active ? 'page' : undefined}
            style={{
              position: 'relative', background: 'none', border: 'none', padding: 0, cursor: 'pointer',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
              color: active && !t.fab ? 'var(--text-on-brand)' : active ? 'var(--marca-texto)' : 'var(--text-2)',
              fontFamily: 'inherit', fontSize: 14, letterSpacing: '-0.01em', fontWeight: active ? 800 : 700, minWidth: 0,
            }}
          >
            {t.fab ? (
              // "Cargar": una tecla en relieve, siempre a mano.
              <span className="boton-marca" style={{ width: 34, height: 34, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <PlusIcon width={22} height={22} strokeWidth={2.6 as any} />
              </span>
            ) : (
              <span key={active ? 'on' : 'off'} className={active ? 'anim-rebote' : undefined} style={{ display: 'flex', alignItems: 'center', height: 34 }}><Ico width={24} height={24} /></span>
            )}
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%', lineHeight: 1.25 }}>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
};

export default TabBar;
