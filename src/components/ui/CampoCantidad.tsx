import React, { useRef, useState } from 'react';
import { crearDetectorLector } from '../../lib/useLectorFisico';

/**
 * Cantidad escrita a mano, en una pantalla donde también se usa el lector físico. Con el cursor acá el lector "escribe"
 * el código en la cantidad (quedaban 7.791.234.500.040 unidades cobradas): se vuelve a lo que había antes de la lectura
 * y el código se entrega aparte. `alCambiar` recibe solo números ('' = vacío).
 */
const CampoCantidad: React.FC<{
  valor: string;
  alCambiar: (texto: string) => void;
  alLeerCodigo: (codigo: string) => void;
  largo?: number; // cuántos números puede tener una cantidad
} & Pick<React.InputHTMLAttributes<HTMLInputElement>, 'aria-label' | 'placeholder' | 'style'>> = ({ valor, alCambiar, alLeerCodigo, largo = 5, ...resto }) => {
  const [txt, setTxt] = useState<string | null>(null); // null = no se está escribiendo
  const [detectar] = useState(() => crearDetectorLector());
  const ultima = useRef(-Infinity);
  const antes = useRef(valor); // lo que había antes de la tanda de teclas pegadas
  return (
    <input className="campo" type="text" inputMode="numeric" autoComplete="off" {...resto} value={txt ?? valor}
      onFocus={e => e.target.select()}
      onKeyDown={e => {
        if (e.timeStamp - ultima.current > 60) antes.current = txt ?? valor;
        ultima.current = e.timeStamp;
        const codigo = detectar(e.key, e.timeStamp);
        if (e.key === 'Enter') e.currentTarget.blur();
        if (codigo) { alCambiar(antes.current); alLeerCodigo(codigo); }
      }}
      onChange={e => {
        const t = e.target.value.replace(/\D/g, '');
        setTxt(t);
        alCambiar(t.length > largo ? antes.current : t);
      }}
      onBlur={() => setTxt(null)} />
  );
};

export default CampoCantidad;
