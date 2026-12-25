import { useEffect, useRef, type RefObject } from 'react';

/** El "atrás" de Android hace lo mismo que la flecha de la pantalla: por defecto sale de una y se pierde lo que se
 *  venía cargando. `pagina`: algo de la pantalla, para no contestar cuando quedó tapada por otra. */
export function useAtras(activo: boolean, pagina: RefObject<HTMLElement | null>, alVolver: () => void) {
  const fn = useRef(alVolver);
  fn.current = alVolver;
  useEffect(() => {
    if (!activo) return;
    const atras = (e: Event) => (e as CustomEvent<{ register: (prioridad: number, h: (sigue: () => void) => void) => void }>).detail
      .register(50, sigue => { if (pagina.current?.closest('.ion-page-hidden')) sigue(); else fn.current(); });
    document.addEventListener('ionBackButton', atras);
    return () => document.removeEventListener('ionBackButton', atras);
  }, [activo, pagina]);
}
