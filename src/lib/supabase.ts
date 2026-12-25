import { createClient, processLock } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  // Mensaje claro si faltan las claves
  console.error(
    '⚠️ Faltan las claves de Supabase. Creá un archivo .env en la raíz con:\n' +
    'VITE_SUPABASE_URL=...\nVITE_SUPABASE_ANON_KEY=...\n' +
    'Ver supabase/SETUP.md para más detalle.'
  );
}

/** fetch con tiempo límite: en el celular una red colgada dejaba consultas esperando para siempre.
 *  Al vencer falla como sin internet y la app sigue con lo guardado (la cola reintenta). */
export function fetchConLimite(ms: number, base: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  return (input, init) => {
    if (typeof AbortSignal.timeout !== 'function') return base(input, init); // WebView muy viejo
    const limite = AbortSignal.timeout(ms);
    const signal = init?.signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([init.signal, limite]) : (init?.signal ?? limite);
    return base(input, { ...init, signal });
  };
}

/** Sin sesión a mano, supabase-js manda el pedido igual, como anónimo: el servidor contesta "no autorizado" o cero filas
 *  y la venta se tomaba por rechazada y la caja por vacía. Desde auth-js 2.121 eso dura hasta 60 s después de un corte.
 *  Ningún pedido de datos de la app es anónimo: se corta como si no hubiera internet y la cola reintenta. */
export function exigirSesion(clave: string, base: typeof fetch): typeof fetch {
  return (input, init) => {
    const destino = input instanceof Request ? input.url : String(input);
    const auth = new Headers(init?.headers).get('Authorization');
    if (destino.includes('/rest/v1/') && (!auth || auth === `Bearer ${clave}`)) {
      return Promise.reject(new TypeError('Failed to fetch: sin sesión'));
    }
    return base(input, init);
  };
}

// Placeholders si faltan las env (tests/CI): importar este módulo no debe tirar
// "supabaseUrl is required". El uso real se gatea con supabaseConfigurado.
export const supabase = createClient(url || 'http://localhost:54321', anonKey || 'placeholder-anon-key', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    // La app es una sola ventana (WebView): el candado del navegador (navigator.locks) puede quedar
    // tomado al volver de segundo plano en Android y trabar todas las consultas.
    lock: processLock,
  },
  // Sin reintentos propios de la librería: sin internet cada consulta esperaba 7 s (1 + 2 + 4) antes de mostrar lo
  // guardado. La app ya reintenta por su lado (cola, sincronización y al volver a cada pantalla).
  db: { retry: false },
  global: { fetch: exigirSesion(anonKey || 'placeholder-anon-key', fetchConLimite(45_000)) }, // 45 s: alcanza para subir una foto con señal floja
});

export const supabaseConfigurado = !!(url && anonKey);
