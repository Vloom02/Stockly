// ═══════════════════════════════════════════════════════════════════════════
// Foto de producto: cámara/galería (Capacitor Camera, ya redimensiona) →
// Supabase Storage, bucket público `productos`, path {comercio}/{producto}.jpg.
// ponytail: la subida es SOLO online — sin conexión se avisa y no se encola;
// si algún día hace falta, encolar el base64 en el outbox.
// ═══════════════════════════════════════════════════════════════════════════
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { supabase } from './supabase';

function base64ABlob(b64: string): Blob {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: 'image/jpeg' });
}

/**
 * Abre cámara/galería, sube la foto y devuelve la URL pública (con cache-bust).
 * Devuelve null si el usuario canceló. Lanza Error con mensaje legible si falla.
 */
export async function elegirYSubirFoto(comercioId: string, productoId: string): Promise<string | null> {
  if (!navigator.onLine) throw new Error('Necesitás conexión para subir la foto');

  let foto;
  try {
    foto = await Camera.getPhoto({
      resultType: CameraResultType.Base64,
      source: CameraSource.Prompt,   // el usuario elige cámara o galería
      quality: 65,
      width: 180,                    // se muestra a 44-56 px: 180 cubre una pantalla 3x (320 era casi el triple de peso)
      correctOrientation: true,      // ponytail: sin thumb aparte — bajar el tamaño de captura
    });
  } catch (e) {
    if (/denied/i.test((e as Error)?.message ?? '')) // sin permiso no es "canceló": tocaba la foto y no pasaba nada
      throw new Error('El celular no deja usar la cámara. Activá el permiso en Ajustes de Android → Aplicaciones → Stockly → Permisos.');
    return null; // canceló el selector
  }
  if (!foto.base64String) return null;

  // Un nombre nuevo cada vez, sin `upsert`: para reemplazar, Storage pide además permiso de lectura, y sin él rechazaba
  // hasta la primera foto ("violates row-level security"): no se podía guardar ninguna.
  // ponytail: la foto anterior queda en el servidor (unos 8 KB); borrarla necesita ese mismo permiso de lectura.
  const path = `${comercioId}/${productoId}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('productos')
    // Caché de un año (antes 1 hora: cada hora se volvían a bajar todas las fotos).
    .upload(path, base64ABlob(foto.base64String), { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) { console.warn('[foto]', error.message); throw new Error('No se pudo subir la foto. Probá de nuevo con internet.'); }

  const { data } = supabase.storage.from('productos').getPublicUrl(path);
  return data.publicUrl;
}
