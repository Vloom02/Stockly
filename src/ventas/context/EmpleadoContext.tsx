// ═══════════════════════════════════════════════════════════════════════════
// Cajeros por legajo + contraseña (capa de la app, sobre la cuenta del negocio).
// El cajero inicia su turno → queda como "empleado activo" y sus ventas se
// atribuyen a él. Distinto de los empleados de Stockly (que son cuentas).
// ═══════════════════════════════════════════════════════════════════════════
import { hora24 } from '../../lib/vencimientos';
import React, { createContext, useContext, useState, useEffect, useRef, ReactNode, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { useAuth as useAuthStockly } from '../../context/AuthContext';
import { useOwner } from './OwnerContext';
import { openDB, getLocalSetting, setLocalSetting } from '../lib/outbox';
import { guardarCredencialOffline, verificarCredencialOffline, clavePorLegajo } from '../lib/authOffline';
import { borrarHuella, claveHuellaCajero, CLAVE_HUELLA_DUENO } from '../lib/huella';
import { inicioDeTurno } from '../lib/caja';

export interface EmpleadoVenta { id: string; legajo: string; nombre: string; activo?: boolean; }
export interface CajeroActivo { id: string; legajo: string; nombre: string; admin?: boolean; desde?: number; }

const KEY = 'cajero-activo';
const KEY_LISTA = 'empleados-cache';
const KEY_ABIERTOS = 'turnos-abiertos'; // id del empleado → desde cuándo, hasta que cierra la caja
const KEY_ACTIVIDAD = 'ventas:ultima-actividad-dueno';
/** Sin internet y sin clave guardada nadie queda trabado: se atiende "sin turno", solo vendiendo. */
export const SIN_TURNO: CajeroActivo = { id: 'sin-turno', legajo: '—', nombre: 'Sin turno' };

interface Ctx {
  cajero: CajeroActivo | null;
  empleados: EmpleadoVenta[];
  hayEmpleados: boolean;            // hay ≥1 cajero activo definido
  cargando: boolean;
  iniciarTurno: (legajo: string, pass: string) => Promise<string | null>; // null=ok, string=error
  entrarComoAdmin: (nombre?: string) => void;
  entrarSinTurno: () => void;
  /** `cajaCerrada`: además de salir, termina el turno (la próxima entrada empieza uno nuevo). */
  cerrarTurno: (cajaCerrada?: boolean) => void;
  recargar: () => Promise<void>;
}

const C = createContext<Ctx | undefined>(undefined);

export const EmpleadoProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { comercio } = useAuth();
  const { lockMin, lock } = useOwner();
  const [cajero, setCajero] = useState<CajeroActivo | null>(null);
  const [empleados, setEmpleados] = useState<EmpleadoVenta[]>([]);
  const [cargando, setCargando] = useState(true);

  // La lista se guarda en el celular: sin internet llegaba vacía, "no había empleados" y la
  // tablet quedaba sin turno, con todo lo del dueño a la vista.
  const recargar = useCallback(async () => {
    if (!comercio) { setEmpleados([]); return; }
    try {
      const { data, error } = await supabase.rpc('listar_empleados_venta', { p: { comercio_id: comercio.id } });
      if (error) throw error;
      const lista = (data as EmpleadoVenta[]) ?? [];
      setEmpleados(lista);
      openDB().then(() => setLocalSetting(KEY_LISTA, JSON.stringify(lista))).catch(() => {});
    } catch {
      try { await openDB(); const raw = await getLocalSetting(KEY_LISTA); if (raw) setEmpleados(JSON.parse(raw)); } catch { /* */ }
    }
  }, [comercio]);

  // Cargar el cajero persistido + la lista al entrar al comercio.
  useEffect(() => {
    if (!comercio) { setCargando(false); return; }
    setCargando(true);
    (async () => {
      try {
        await openDB();
        const saved = await getLocalSetting(KEY);
        if (saved) {
          try {
            const c = JSON.parse(saved) as CajeroActivo;
            // Backfill: un cajero viejo sin `desde` rompía el agrupado del turno.
            if (!c.desde) { c.desde = Date.now(); setLocalSetting(KEY, JSON.stringify(c)).catch(() => {}); }
            // El turno del dueño no sobrevive a cerrar la app: con la tablet en la mano, atrasando el reloj se
            // recuperaba sin la clave. Vuelve a poner la clave.
            if (c.admin) setLocalSetting(KEY, '').catch(() => {});
            else setCajero(c);
          } catch { /* */ }
        }
      } catch { /* */ }
      // Con la lista guardada ya se puede pedir turno; la del servidor llega por detrás.
      try {
        const raw = await getLocalSetting(KEY_LISTA);
        if (raw) { setEmpleados(JSON.parse(raw)); setCargando(false); }
      } catch { /* */ }
      await recargar();
      setCargando(false);
    })();
  }, [comercio, recargar]);

  const persistir = (c: CajeroActivo | null) => {
    openDB().then(() => setLocalSetting(KEY, c ? JSON.stringify(c) : '')).catch(() => {});
  };

  const leerAbiertos = async (): Promise<Record<string, number>> => {
    await openDB();
    try { return JSON.parse((await getLocalSetting(KEY_ABIERTOS)) || '{}'); } catch { return {}; }
  };
  const empezarTurno = useCallback(async (e: { id: string; legajo: string; nombre: string }, conInternet = false) => {
    let desde = Date.now();
    try {
      const abiertos = await leerAbiertos();
      const ahora = desde;
      desde = inicioDeTurno(abiertos[e.id], ahora);
      // Si mientras tanto cerró la caja en otro equipo, ese turno ya terminó: seguirlo contaba dos veces lo ya cerrado.
      if (comercio && conInternet && desde < ahora) {
        const { data } = await supabase.from('ventas_cierres').select('id').eq('comercio_id', comercio.id)
          .eq('cajero_legajo', e.legajo).gt('hasta', new Date(desde).toISOString()).limit(1);
        if (data?.length) desde = ahora;
      }
      await setLocalSetting(KEY_ABIERTOS, JSON.stringify({ ...abiertos, [e.id]: desde }));
    } catch { /* sin almacenamiento: turno nuevo */ }
    const c: CajeroActivo = { ...e, desde };
    setCajero(c); persistir(c);
  }, [comercio]);

  // Sin conexión: verificar contra la cache local (PBKDF2, 72 h desde el
  // último login online de ESE legajo). Ver lib/authOffline.ts.
  const iniciarTurnoOffline = useCallback(async (legajo: string, pass: string): Promise<string | null> => {
    const { ok, extra, bloqueadoHasta } = await verificarCredencialOffline(clavePorLegajo(legajo), pass);
    const e = extra as { id?: string; legajo?: string; nombre?: string } | undefined;
    if (bloqueadoHasta) return `Muchos intentos. Esperá hasta las ${hora24(new Date(bloqueadoHasta))}.`;
    if (!ok || !e?.id) return 'Sin internet no se puede comprobar: esa clave no es, o hace más de 3 días que no entrás con internet.';
    await empezarTurno({ id: e.id, legajo: e.legajo!, nombre: e.nombre! });
    return null;
  }, [empezarTurno]);

  const iniciarTurno = useCallback(async (legajo: string, pass: string): Promise<string | null> => {
    if (!comercio) return 'Sin comercio';
    try {
      const { data, error } = await supabase.rpc('verificar_empleado_venta', {
        p: { comercio_id: comercio.id, legajo: legajo.trim(), pass },
      });
      if (error) return iniciarTurnoOffline(legajo, pass); // error de red, no de credenciales
      const r = data as { ok?: boolean; id?: string; legajo?: string; nombre?: string };
      if (!r?.ok) return 'Esa clave no es. Si te equivocás muchas veces seguidas, se traba unos minutos.';
      await empezarTurno({ id: r.id!, legajo: r.legajo!, nombre: r.nombre! }, true);
      // Renovar el fallback offline de este legajo (72 h).
      guardarCredencialOffline(clavePorLegajo(legajo), pass, { id: r.id, legajo: r.legajo, nombre: r.nombre });
      return null;
    } catch {
      return iniciarTurnoOffline(legajo, pass);
    }
  }, [comercio, iniciarTurnoOffline, empezarTurno]);

  const entrarComoAdmin = useCallback((nombre = 'Administrador') => {
    const c: CajeroActivo = { id: 'admin', legajo: '—', nombre, admin: true, desde: Date.now() };
    setCajero(c); persistir(c);
  }, []);

  const cajeroRef = useRef(cajero);
  cajeroRef.current = cajero;
  const cerrarTurno = useCallback((cajaCerrada = false) => {
    const id = cajeroRef.current?.id;
    if (cajaCerrada && id) {
      leerAbiertos().then(({ [id]: _, ...resto }) => setLocalSetting(KEY_ABIERTOS, JSON.stringify(resto))).catch(() => {});
    }
    setCajero(null); persistir(null);
    window.history.replaceState(null, '', '/'); // el que sigue no cae en la pantalla del anterior ("Cerrar caja")
    void recargar(); // un empleado nuevo o dado de baja desde otro equipo se ve sin reabrir la app
  }, [recargar]);

  const entrarSinTurno = useCallback(() => {
    const c = { ...SIN_TURNO, desde: Date.now() };
    setCajero(c); persistir(c);
  }, []);

  // El turno del dueño se cierra solo tras los minutos de bloqueo sin tocar la pantalla: si deja
  // la tablet del local, el que sigue no entra con todo lo del dueño (antes no vencía nunca).
  useEffect(() => {
    if (!cajero?.admin) return;
    let ultimoToque = performance.now(); // este reloj no se puede atrasar desde Ajustes de Android
    const tocar = () => { ultimoToque = performance.now(); try { localStorage.setItem(KEY_ACTIVIDAD, String(Date.now())); } catch { /* */ } };
    const revisar = () => {
      const paso = Date.now() - Number(localStorage.getItem(KEY_ACTIVIDAD) ?? 0);
      if (paso < 0 || paso > lockMin * 60_000 || performance.now() - ultimoToque > lockMin * 60_000) cerrarTurno();
    };
    tocar();
    window.addEventListener('pointerdown', tocar, true);
    window.addEventListener('keydown', tocar, true);
    document.addEventListener('visibilitychange', revisar);
    const t = setInterval(revisar, 30_000);
    return () => {
      clearInterval(t);
      window.removeEventListener('pointerdown', tocar, true);
      window.removeEventListener('keydown', tocar, true);
      document.removeEventListener('visibilitychange', revisar);
    };
  }, [cajero?.admin, lockMin, cerrarTurno]);

  // "Atender sin turno" es solo para cuando no hay internet: al volver, cada uno entra con su nombre. Si no, se podía
  // seguir días vendiendo a nombre de nadie (activando modo avión un momento) y salir del control de empleados.
  useEffect(() => {
    if (cajero?.id !== SIN_TURNO.id) return;
    const alVolver = () => { if (navigator.onLine) cerrarTurno(); };
    alVolver();
    window.addEventListener('online', alVolver);
    return () => window.removeEventListener('online', alVolver);
  }, [cajero?.id, cerrarTurno]);

  // Con un cajero en turno, toda la app lo trata como empleado (sin precios, reportes, etc.).
  const { setCajeroEnTurno } = useAuthStockly();
  useEffect(() => { setCajeroEnTurno(cajero && !cajero.admin ? cajero.nombre : null); }, [cajero, setCajeroEnTurno]);
  // Turno de un empleado: el modo dueño se cierra, así no hereda el PIN que el dueño dejó abierto.
  useEffect(() => { if (cajero && !cajero.admin) lock(); }, [cajero, lock]);

  const activos = empleados.filter(e => e.activo !== false);
  const hayEmpleados = activos.length > 0;
  // Android no distingue de quién es el dedo: con empleados, la huella de un cajero abría el modo dueño. Y con dos o más,
  // cualquiera entraba con el nombre de otro y las ventas (y lo que faltara) quedaban a su cargo.
  const legajosConDudas = activos.length > 1 ? activos.map(e => e.legajo).join('|') : '';
  useEffect(() => {
    if (hayEmpleados) void borrarHuella(CLAVE_HUELLA_DUENO);
    if (legajosConDudas) for (const l of legajosConDudas.split('|')) void borrarHuella(claveHuellaCajero(l));
  }, [hayEmpleados, legajosConDudas]);

  return (
    <C.Provider value={{ cajero, empleados, hayEmpleados, cargando, iniciarTurno, entrarComoAdmin, entrarSinTurno, cerrarTurno, recargar }}>
      {children}
    </C.Provider>
  );
};

export const useEmpleado = () => {
  const ctx = useContext(C);
  if (!ctx) throw new Error('useEmpleado must be inside EmpleadoProvider');
  return ctx;
};
