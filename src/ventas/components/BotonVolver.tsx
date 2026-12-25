import React from 'react';
import { useHistory } from 'react-router-dom';
import { ArrowLeftIcon } from './ui/icons';

/** Salida segura: siempre hay un "Volver" grande arriba. Vuelve de verdad a donde estaba: con `push`, el atrás de Android
 *  después volvía a esta misma pantalla. */
const BotonVolver: React.FC<{ a?: string; titulo?: string; accion?: React.ReactNode }> = ({ a = '/ventas/mas', titulo, accion }) => {
  const history = useHistory();
  const boton = (
    <button type="button" onClick={() => { if (history.length > 1) history.goBack(); else history.push(a); }} className="pressable"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 48, padding: '0 16px 0 10px', marginBottom: titulo ? 0 : 12, flexShrink: 0, borderRadius: 'var(--radius-full)', border: 'none', boxShadow: 'var(--shadow-sm)', background: 'var(--surface)', color: 'var(--text)', fontSize: 17, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
      <ArrowLeftIcon size={22} /> Volver
    </button>
  );
  if (!titulo) return boton;
  // Al lado del botón, como en las pantallas de Mercadería: acá quedaba abajo y con otro tamaño en cada una.
  return (
    <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, rowGap: 8, marginBottom: 12 }}>
      {boton}
      <h1 style={{ fontSize: 22, fontWeight: 800, flex: 1, minWidth: 100, letterSpacing: '-0.02em', margin: 0 }}>{titulo}</h1>
      {accion}
    </header>
  );
};

export default BotonVolver;
