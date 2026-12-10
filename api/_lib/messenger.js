// ═══════════════════════════════════════════════════════════════════
// MESSENGER — enviar mensajes por la página de Facebook de Barrio Inn
// Los chats de Messenger se guardan con id "fb_<PSID>" para no mezclarse
// con los números de WhatsApp.
// ═══════════════════════════════════════════════════════════════════
import { CONFIG } from './config.js';
import { partirTexto } from './whatsapp.js';

export const PREFIJO = 'fb_';
export const esMessenger = id => String(id || '').startsWith(PREFIJO);
export const psidDe = id => String(id || '').slice(PREFIJO.length);

const graph = ruta => `https://graph.facebook.com/${CONFIG.GRAPH_VERSION}/${ruta}`;

async function post(body) {
  if (!CONFIG.FB_PAGE_TOKEN) throw new Error('Falta FB_PAGE_TOKEN en Vercel');
  const res = await fetch(graph('me/messages') + '?access_token=' + encodeURIComponent(CONFIG.FB_PAGE_TOKEN), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Messenger ${res.status}: ${json?.error?.message || JSON.stringify(json)}`);
    err.codigo = json?.error?.code;
    err.subcodigo = json?.error?.error_subcode;
    // 10 / 2018278 = fuera de la ventana de 24 h
    err.fueraDeVentana = json?.error?.error_subcode === 2018278 || (json?.error?.code === 10 && /24|window|ventana/i.test(json?.error?.message || ''));
    throw err;
  }
  return json;
}

// Messenger no interpreta *negritas* como WhatsApp: las quitamos
export function formatoMessenger(texto) {
  return String(texto || '')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])/g, '$1$2')
    .replace(/~([^~\n]+)~/g, '$1');
}

// Devuelve los ids (mid) de los mensajes enviados
export async function enviarTexto(chatId, texto) {
  const ids = [];
  for (const parte of partirTexto(formatoMessenger(texto), 1900)) {
    const r = await post({ recipient: { id: psidDe(chatId) }, messaging_type: 'RESPONSE', message: { text: parte } });
    ids.push(r?.message_id);
  }
  return ids;
}

// Visto + "escribiendo…"
export async function marcarLeido(chatId) {
  for (const accion of ['mark_seen', 'typing_on']) {
    try { await post({ recipient: { id: psidDe(chatId) }, sender_action: accion }); }
    catch (e) { console.warn('Messenger sender_action falló:', e.message); return; }
  }
}

// Las imágenes de Messenger llegan con URL directa
export async function descargarMedia(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 4.5 * 1024 * 1024) return null;
    return { base64: buf.toString('base64'), mime: res.headers.get('content-type') || 'image/jpeg' };
  } catch (e) {
    console.warn('Messenger descargarMedia falló:', e.message);
    return null;
  }
}

// Nombre del perfil (si Meta lo permite; si no, null)
export async function nombrePerfil(chatId) {
  if (!CONFIG.FB_PAGE_TOKEN) return null;
  try {
    const res = await fetch(graph(psidDe(chatId)) + '?fields=first_name,last_name&access_token=' + encodeURIComponent(CONFIG.FB_PAGE_TOKEN));
    if (!res.ok) return null;
    const j = await res.json();
    return [j.first_name, j.last_name].filter(Boolean).join(' ') || null;
  } catch { return null; }
}

// Convierte un evento de Messenger a { texto, tipo, url? } (o null si no amerita respuesta)
export function extraerTextoMessenger(evento) {
  if (evento.postback) return { texto: evento.postback.title || evento.postback.payload || '', tipo: 'postback' };
  const m = evento.message;
  if (!m) return null;
  if (m.quick_reply && m.text) return { texto: m.text, tipo: 'text' };
  const adj = m.attachments?.[0];
  if (!adj) return m.text ? { texto: m.text, tipo: 'text' } : null;
  const extra = m.text ? ` ${m.text}` : '';
  switch (adj.type) {
    case 'image':
      if (m.sticker_id) return null; // stickers / "me gusta": no ameritan respuesta
      return { texto: (m.text || '').trim(), tipo: 'image', url: adj.payload?.url };
    case 'audio': return { texto: '[El cliente mandó una nota de voz. No puedes escucharla: pídele amablemente que lo escriba.]', tipo: 'audio' };
    case 'video': return { texto: `[El cliente mandó un video que no puedes ver]${extra}`, tipo: 'video' };
    case 'file': return { texto: `[El cliente mandó un archivo]${extra}`, tipo: 'document' };
    case 'location': return { texto: `[Ubicación compartida]${extra}`, tipo: 'location' };
    default: return { texto: `[Mensaje de tipo ${adj.type}]${extra}`.trim(), tipo: adj.type };
  }
}
