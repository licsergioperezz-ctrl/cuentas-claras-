'use strict';
const URL_ = (window.CONFIG.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = window.CONFIG.SUPABASE_KEY || '';
const $app = document.getElementById('app');
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
let session = store.get('session');
let debts = null;
let view = { name: 'list' };
let invite = new URLSearchParams(location.search).get('codigo') || store.get('invite');
if (invite) store.set('invite', invite);

// ---------- utilidades ----------
// Todo texto se inserta como nodo de texto, nunca como HTML.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) k in el ? (el[k] = v) : el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(c => c != null && c !== false));
  return el;
}
const money = c => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(c / 100);
const day = s => new Date(s + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function toCents(text) {
  const t = String(text).replace(/[\s$,]/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const c = Math.round(Number(t) * 100);
  return c > 0 ? c : null;
}
let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 4500);
}

// ---------- servidor ----------
async function api(path, body, token) {
  let res;
  try {
    res = await fetch(URL_ + path, {
      method: 'POST', cache: 'no-store',
      headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body || {})
    });
  } catch { throw new Error('No hay conexión con el servidor'); }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = new Error(data?.message || data?.msg || data?.error_description || 'Error ' + res.status);
    e.status = res.status; throw e;
  }
  return data;
}
function saveSession(s) {
  session = s && { access: s.access_token, refresh: s.refresh_token, expires: Date.now() + s.expires_in * 1000,
                   uid: s.user.id, name: s.user.user_metadata?.name || '' };
  store.set('session', session);
}
let refreshing;
async function token() {
  if (Date.now() < session.expires - 60000) return session.access;
  refreshing ||= api('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh })
    .then(saveSession)
    .catch(e => { if (e.status === 400 || e.status === 401) logout(); throw e; })
    .finally(() => (refreshing = null));
  await refreshing;
  return session.access;
}
const rpc = async (fn, args) => api('/rest/v1/rpc/' + fn, args, await token());

let seq = 0;
async function load() {
  if (!session) return;
  const uid = session.uid, mine = ++seq;
  try {
    const fresh = await rpc('my_data');
    if (session?.uid !== uid || mine !== seq) return; // llegó tarde: ya hay una lectura más nueva
    document.getElementById('offline').hidden = true;
    const changed = JSON.stringify(fresh) !== JSON.stringify(debts);
    debts = fresh; store.set('cache:' + uid, fresh);
    if (changed) render(true);
  } catch (e) {
    if (!e.status) document.getElementById('offline').hidden = false;
    else toast(e.message);
  }
}
// Ejecuta una acción sin permitir doble toque y vuelve a leer del servidor.
async function act(button, fn) {
  button.disabled = true;
  try { await fn(); await load(); if (session && debts) render(); }
  catch (e) { toast(e.message); }
  finally { button.disabled = false; }
}
function logout() {
  if (session) store.set('cache:' + session.uid, null);
  session = null; debts = null; view = { name: 'list' };
  store.set('session', null); render();
}
document.getElementById('logout').onclick = logout;
const go = v => { view = v; render(); scrollTo(0, 0); };

// ---------- formularios ----------
function field(label, props) {
  const input = h(props.options ? 'select' : 'input', props.options ? { name: props.name } : props,
    props.options?.map(([v, t]) => h('option', { value: v }, t)));
  return h('label', {}, label, input);
}
function form(fields, submitText, onSubmit) {
  const btn = h('button', { type: 'submit' }, submitText);
  return h('form', { onsubmit: e => { e.preventDefault(); act(btn, () => onSubmit(Object.fromEntries(new FormData(e.target)))); } },
    fields, h('div', { className: 'actions' }, btn));
}

// ---------- cálculos ----------
const status = p => p.cancelled_at ? 'cancelled' : p.rejected_at ? 'rejected'
  : p.debtor_ok_at && p.creditor_ok_at ? 'ok' : 'pending';
const sum = (d, s) => d.payments.filter(p => status(p) === s).reduce((a, p) => a + p.amount_cents, 0);
const joined = d => d.debtor_id && d.creditor_id;
const iOwe = d => d.debtor_id === session.uid;
const otherName = d => (iOwe(d) ? d.creditor_name : d.debtor_name) || 'la otra persona';
const toApprove = d => d.payments.filter(p => status(p) === 'pending' && p.proposed_by !== session.uid).length;
const bar = d => h('div', { className: 'bar' }, h('i', { style: `width:${100 * sum(d, 'ok') / d.amount_cents}%` }));

// ---------- pantallas ----------
function authScreen() {
  let signup = !!invite;
  const box = h('section', { className: 'card' });
  const draw = () => box.replaceChildren(
    h('h2', {}, signup ? 'Crear cuenta' : 'Entrar'),
    invite ? h('p', { className: 'muted' }, 'Te invitaron a una deuda. Entra o crea tu cuenta para revisarla.') : '',
    form([
      signup ? field('Tu nombre', { name: 'name', required: true, maxLength: 40, autocomplete: 'name' }) : null,
      field('Correo', { name: 'email', type: 'email', required: true, autocomplete: 'email' }),
      field('Contraseña', { name: 'password', type: 'password', required: true, minLength: 6, autocomplete: signup ? 'new-password' : 'current-password' })
    ], signup ? 'Crear cuenta' : 'Entrar', async v => {
      const s = signup
        ? await api('/auth/v1/signup', { email: v.email, password: v.password, data: { name: v.name.trim() } })
        : await api('/auth/v1/token?grant_type=password', { email: v.email, password: v.password });
      if (!s.access_token) { toast('Revisa tu correo para confirmar la cuenta y luego entra.'); signup = false; return draw(); }
      saveSession(s); debts = null; render();
    }),
    h('button', { className: 'link', onclick: () => { signup = !signup; draw(); } },
      signup ? 'Ya tengo cuenta' : 'No tengo cuenta')
  );
  draw();
  return [box];
}

function inviteCard() {
  const box = h('section', { className: 'card' }, h('p', { className: 'muted' }, 'Buscando invitación…'));
  const code = invite;
  const close = () => { invite = null; store.set('invite', null); history.replaceState(null, '', location.pathname); render(); };
  rpc('preview_invite', { p_code: code }).then(p => {
    if (!p) return box.replaceChildren(h('p', {}, 'La invitación no existe, ya se usó o es tuya.'),
      h('button', { className: 'sec', onclick: close }, 'Cerrar'));
    box.replaceChildren(
      h('h2', {}, 'Invitación de ' + p.from),
      h('p', { className: 'muted' }, p.concept),
      h('p', { className: 'big' }, money(p.amount_cents)),
      h('p', {}, p.you_owe ? `Al aceptar reconoces que le debes esta cantidad a ${p.from}.`
                           : `Al aceptar confirmas que ${p.from} te debe esta cantidad.`),
      form([field('Tu nombre', { name: 'name', required: true, maxLength: 40, value: session.name })], 'Aceptar deuda',
        async v => { await rpc('join_debt', { p_code: code, p_name: v.name }); close(); }),
      h('button', { className: 'link', onclick: close }, 'No aceptar'));
  }).catch(e => box.replaceChildren(h('p', {}, e.message), h('button', { className: 'sec', onclick: close }, 'Cerrar')));
  return box;
}

function listScreen() {
  const cards = debts.map(d => h('button', { className: 'card', onclick: () => go({ name: 'debt', id: d.id }) },
    h('div', { className: 'row' }, h('strong', {}, d.concept), h('span', { className: 'amt' }, money(d.amount_cents - sum(d, 'ok')))),
    h('p', { className: 'muted' }, !joined(d) ? 'Esperando que acepten la invitación'
      : (iOwe(d) ? 'Le debes a ' : 'Te debe ') + otherName(d)),
    bar(d),
    toApprove(d) ? h('span', { className: 'tag' }, `${toApprove(d)} por autorizar`) : null));
  return [
    invite ? inviteCard() : null,
    cards.length ? cards : h('p', { className: 'muted' }, 'Todavía no tienes deudas registradas.'),
    h('div', { className: 'actions' },
      h('button', { onclick: () => go({ name: 'new' }) }, 'Nueva deuda'),
      h('button', { className: 'sec', onclick: () => go({ name: 'code' }) }, 'Tengo un código'))
  ];
}

const back = () => h('button', { className: 'link', onclick: () => go({ name: 'list' }) }, '‹ Mis deudas');

function newScreen() {
  return [back(), h('section', { className: 'card' }, h('h2', {}, 'Nueva deuda'),
    form([
      field('Tu nombre', { name: 'name', required: true, maxLength: 40, value: session.name }),
      field('¿Quién debe?', { name: 'who', options: [['them', 'Me deben a mí'], ['me', 'Yo debo']] }),
      field('Concepto', { name: 'concept', required: true, maxLength: 80, placeholder: 'Préstamo, moto, renta…' }),
      field('Monto total (MXN)', { name: 'amount', required: true, inputMode: 'decimal', placeholder: '5000' })
    ], 'Crear e invitar', async v => {
      const cents = toCents(v.amount);
      if (!cents) throw new Error('Escribe un monto válido, por ejemplo 1500.50');
      const code = await rpc('create_debt', { p_concept: v.concept, p_amount_cents: cents, p_i_owe: v.who === 'me', p_name: v.name });
      await load();
      const d = debts.find(x => x.invite_code === code);
      go(d ? { name: 'debt', id: d.id } : { name: 'list' });
    }))];
}

function codeScreen() {
  return [back(), h('section', { className: 'card' }, h('h2', {}, 'Código de invitación'),
    form([field('Código', { name: 'code', required: true, maxLength: 10, autocapitalize: 'characters' })], 'Revisar',
      async v => { invite = v.code.trim().toUpperCase(); store.set('invite', invite); go({ name: 'list' }); }))];
}

function inviteBox(d) {
  const link = location.origin + location.pathname + '?codigo=' + d.invite_code;
  return h('section', { className: 'card' },
    h('h2', {}, 'Invita a la otra persona'),
    h('p', { className: 'muted' }, 'La deuda queda activa cuando la acepte. Comparte el enlace solo con esa persona.'),
    h('p', { className: 'code' }, d.invite_code),
    h('div', { className: 'actions' },
      h('button', { onclick: async () => {
        try {
          if (navigator.share) await navigator.share({ title: 'Cuentas Claras', text: `Revisa nuestra deuda: ${d.concept}`, url: link });
          else { await navigator.clipboard.writeText(link); toast('Enlace copiado'); }
        } catch (e) { if (e.name !== 'AbortError') toast('Copia este enlace: ' + link); }
      } }, 'Compartir enlace'),
      h('button', { className: 'sec danger', onclick: e => confirm('¿Borrar esta deuda?') &&
        act(e.target, async () => { await rpc('delete_debt', { p_debt: d.id }); go({ name: 'list' }); }) }, 'Borrar')));
}

function paymentRow(d, p) {
  const s = status(p), mine = p.proposed_by === session.uid;
  const tag = {
    ok: ['ok', '✓ Autorizado por ambos'],
    rejected: ['no', mine ? `Rechazado por ${otherName(d)}` : 'Lo rechazaste'],
    cancelled: ['no', 'Cancelado'],
    pending: ['', mine ? `Esperando a ${otherName(d)}` : 'Falta tu autorización']
  }[s];
  const respond = (btn, ok) => act(btn, () => rpc('respond_payment', { p_payment: p.id, p_approve: ok }));
  return h('article', { className: 'card' + (s === 'rejected' || s === 'cancelled' ? ' void' : '') },
    h('div', { className: 'row' }, h('span', { className: 'amt' }, money(p.amount_cents)), h('span', { className: 'muted' }, day(p.paid_on))),
    p.note ? h('p', { className: 'muted' }, p.note) : null,
    h('p', { className: 'muted' }, 'Registrado por ' + (mine ? 'ti' : otherName(d))),
    h('span', { className: 'tag ' + tag[0] }, tag[1]),
    s !== 'pending' ? null : h('div', { className: 'actions' }, mine
      ? h('button', { className: 'sec danger', onclick: e => act(e.target, () => rpc('cancel_payment', { p_payment: p.id })) }, 'Cancelar')
      : [h('button', { onclick: e => confirm(`¿Autorizar abono de ${money(p.amount_cents)}?`) && respond(e.target, true) }, 'Autorizar'),
         h('button', { className: 'sec danger', onclick: e => confirm('¿Rechazar este abono?') && respond(e.target, false) }, 'Rechazar')]));
}

function debtScreen(d) {
  const paid = sum(d, 'ok'), pending = sum(d, 'pending'), left = d.amount_cents - paid;
  return [
    back(),
    h('section', { className: 'card' },
      h('h2', {}, d.concept),
      h('p', { className: 'muted' }, !joined(d) ? 'Sin aceptar todavía' : (iOwe(d) ? 'Le debes a ' : 'Te debe ') + otherName(d)),
      h('p', { className: 'big' }, money(left)),
      bar(d),
      h('p', { className: 'muted' }, `Abonado ${money(paid)} de ${money(d.amount_cents)}`),
      pending ? h('p', { className: 'muted' }, `${money(pending)} pendiente de autorizar (aún no se descuenta)`) : null,
      left === 0 ? h('span', { className: 'tag ok' }, '✓ Deuda liquidada') : null),
    !joined(d) ? inviteBox(d) : left - pending > 0 ? h('section', { className: 'card' },
      h('h2', {}, 'Registrar abono'),
      form([
        field('Monto', { name: 'amount', required: true, inputMode: 'decimal' }),
        field('Fecha', { name: 'date', type: 'date', required: true, value: today(), max: today() }),
        field('Nota (opcional)', { name: 'note', maxLength: 140, placeholder: 'Transferencia, efectivo…' })
      ], 'Enviar para autorizar', async v => {
        const cents = toCents(v.amount);
        if (!cents) throw new Error('Escribe un monto válido');
        await rpc('add_payment', { p_debt: d.id, p_amount_cents: cents, p_note: v.note, p_paid_on: v.date });
      })) : null,
    h('h3', {}, 'Historial'),
    d.payments.length ? d.payments.map(p => paymentRow(d, p)) : h('p', { className: 'muted' }, 'Sin abonos todavía.')
  ];
}

// Una actualización en segundo plano no debe borrar lo que se está escribiendo.
let stale = false;
function render(background) {
  const typing = [...$app.querySelectorAll('input:not([type=date])')].some(i => i.value !== i.defaultValue)
    || $app.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
  if (background && (typing || view.name === 'new' || view.name === 'code')) { stale = true; return; }
  stale = false;
  document.getElementById('logout').hidden = !session;
  let nodes;
  if (!URL_ || !KEY) nodes = [h('section', { className: 'card' }, h('h2', {}, 'Falta conectar la base de datos'),
    h('p', {}, 'Abre config.js y pega la URL y la clave de tu proyecto de Supabase. Los pasos están en LEEME.md.'))];
  else if (!session) nodes = authScreen();
  else if (!debts) nodes = [h('p', { className: 'muted' }, 'Cargando…')];
  else if (view.name === 'new') nodes = newScreen();
  else if (view.name === 'code') nodes = codeScreen();
  else {
    const d = view.name === 'debt' && debts.find(x => x.id === view.id);
    nodes = d ? debtScreen(d) : listScreen();
  }
  $app.replaceChildren(...nodes.flat().filter(Boolean));
}

if (session) debts = store.get('cache:' + session.uid);
render();
load();
setInterval(() => { if (!document.hidden) { if (stale) render(true); load(); } }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
addEventListener('online', load);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
