import { useEffect, useRef, useState } from 'react';
import { api } from '@app/api.js';

// Foto de perfil de las acreditaciones. La imagen se pide con la sesión/token (api.dataUrl, igual que los planos: el
// 'img-src' de la app de escritorio no admite blob:) y se guarda en una caché en memoria por acreditación + versión.
const cache = new Map();
const MAX_CACHED = 300;
const MAX_BYTES = 5 * 1024 * 1024;
const SIDE = 600;

const initialsOf = (name) =>
  String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toLocaleUpperCase('es'))
    .join('');

/** Descarga la foto autenticada. Devuelve { src } (data URL) o null si no hay foto / falló. */
export function useCredentialPhoto(id, hasPhoto, version) {
  const key = id && hasPhoto ? `${id}:${version ?? ''}` : null;
  const [state, setState] = useState({ key: null, src: null });
  useEffect(() => {
    if (!key) return undefined;
    if (cache.has(key)) {
      setState({ key, src: cache.get(key) });
      return undefined;
    }
    let cancelled = false;
    api
      .dataUrl(`/api/credentials/${id}/photo?v=${encodeURIComponent(version ?? '')}`)
      .then((src) => {
        cache.set(key, src);
        while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
        if (!cancelled) setState({ key, src });
      })
      .catch(() => {
        if (!cancelled) setState({ key, src: null });
      });
    return () => {
      cancelled = true;
    };
  }, [key, id, version]);
  return key && state.key === key ? state.src : null;
}

/** Foto autenticada como data URL (misma caché que los avatares). Devuelve null si no hay foto o no se pudo leer. */
export async function loadCredentialPhoto(id, hasPhoto, version) {
  if (!id || !hasPhoto) return null;
  const key = `${id}:${version ?? ''}`;
  if (cache.has(key)) return cache.get(key);
  try {
    const src = await api.dataUrl(`/api/credentials/${id}/photo?v=${encodeURIComponent(version ?? '')}`);
    cache.set(key, src);
    while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
    return src;
  } catch {
    return null;
  }
}

/** Imagen redonda/cuadrada con la foto o, si no hay, las iniciales. `src` permite forzar una vista previa local. */
export function CredentialAvatar({ id, hasPhoto, photoUpdatedAt, name, size = 28, round = true, src: forced }) {
  const loaded = useCredentialPhoto(forced ? null : id, hasPhoto, photoUpdatedAt);
  const src = forced ?? loaded;
  return (
    <span className={`cred-avatar${round ? '' : ' square'}`} style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }} aria-hidden={src ? undefined : 'true'}>
      {src ? <img src={src} alt={name ? `Foto de ${name}` : 'Foto'} /> : <span>{initialsOf(name) || '?'}</span>}
    </span>
  );
}

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    r.readAsDataURL(file);
  });

/** Valida el archivo, lo recorta al centro a cuadrado y lo reduce a 600x600 (JPEG 0.85). Devuelve un data URL. */
export async function prepareProfilePhoto(file) {
  if (!file) throw new Error('No se eligió ningún archivo.');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Formato no permitido: use una imagen JPG, PNG o WebP.');
  if (file.size > MAX_BYTES) throw new Error('La imagen supera los 5 MB. Elija una más liviana.');
  const img = new Image();
  img.src = await readAsDataUrl(file);
  try {
    await img.decode();
  } catch {
    throw new Error('No se pudo abrir la imagen: el archivo está dañado o no es válido.');
  }
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) throw new Error('La imagen no es válida.');
  const out = Math.min(SIDE, side);
  const canvas = document.createElement('canvas');
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // fondo para PNG/WebP con transparencia
  ctx.fillRect(0, 0, out, out);
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
  const url = canvas.toDataURL('image/jpeg', 0.85);
  if (!url.startsWith('data:image/jpeg')) throw new Error('No se pudo procesar la imagen.');
  return url;
}

/**
 * Recuadro de foto del formulario. `value` = { dataUrl } (foto nueva pendiente), { remove: true } o null (sin cambios).
 * La foto pendiente se sube al guardar la acreditación.
 */
export function PhotoField({ credential, name, value, onChange, disabled }) {
  const input = useRef(null);
  const [error, setError] = useState('');
  const removed = value?.remove === true;
  const pending = value?.dataUrl ?? null;
  const has = pending ? true : removed ? false : !!credential?.hasPhoto;

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      onChange({ dataUrl: await prepareProfilePhoto(file) });
    } catch (err) {
      setError(err.message);
    }
  }
  const remove = () => {
    setError('');
    onChange(credential?.hasPhoto ? { remove: true } : null);
  };

  return (
    <div className="cred-photo-field">
      <CredentialAvatar id={credential?.id} hasPhoto={credential?.hasPhoto && !removed} photoUpdatedAt={credential?.photoUpdatedAt} name={name} size={120} round={false} src={pending} />
      <div className="cred-photo-actions">
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pick} />
        <button type="button" className="btn small" disabled={disabled} onClick={() => input.current?.click()}>{has ? 'Cambiar' : 'Subir foto'}</button>
        {has && <button type="button" className="btn small" disabled={disabled} onClick={remove}>Quitar</button>}
        <span className="muted small">JPG, PNG o WebP, hasta 5 MB. Se recorta a cuadrado.</span>
        {error && <span className="field-err">{error}</span>}
      </div>
    </div>
  );
}
