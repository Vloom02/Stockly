import { useRef } from 'react';
import { useIonViewWillEnter, useIonViewWillLeave } from '@ionic/react';

/** Vuelve a cargar al regresar a la pantalla, pero no al entrar la primera vez: eso ya lo hace el
 *  useEffect de carga, y juntos pedían todo dos veces.
 *  Cuenta como volver solo si antes se fue: contando entradas se perdía la primera vuelta, porque la primera entrada
 *  pasa antes de que termine de bajar la pantalla (el cierre de caja mostraba la cuenta de antes de vender). */
export function useAlVolver(fn: () => void) {
  const ultima = useRef(fn);
  ultima.current = fn; // Ionic se queda con la primera función: sin esto recargaba con los datos del principio
  const salio = useRef(false);
  useIonViewWillLeave(() => { salio.current = true; });
  useIonViewWillEnter(() => { if (salio.current) { salio.current = false; ultima.current(); } });
}
