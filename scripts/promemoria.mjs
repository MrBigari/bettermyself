// Promemoria serale di The Arena
// Gira su GitHub Actions: se a fine giornata non hai ancora scritto l'entry,
// manda una notifica push a ogni dispositivo su cui hai attivato i promemoria.
//
// Variabili d'ambiente (impostate nel workflow):
//   SUPABASE_URL, SUPABASE_SERVICE_KEY (segreto), VAPID_PUBLIC_KEY,
//   VAPID_PRIVATE_KEY (segreto), VAPID_SUBJECT, MODE = auto | test
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TZ = 'Europe/Rome';
const SEND_FROM = '20:00';   // prima di quest'ora (ora italiana) il controllo non invia nulla

// Data e ora in Italia, indipendentemente dal fuso del server
export function romeNow(date = new Date()) {
  const s = date.toLocaleString('sv-SE', { timeZone: TZ, hour12: false }); // "2026-12-11 20:30:00"
  return { day: s.slice(0, 10), time: s.slice(11, 16) };
}
const romeDay = iso => romeNow(new Date(iso)).day;
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

// Streak che si interrompe stasera se non scrivi: giorni consecutivi fino a ieri
function streakUntilYesterday(days, today) {
  let n = 0, d = addDays(today, -1);
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

export function buildMessage({ streak, conceptTitle, test }) {
  if (test) return { title: '🔔 The Arena', body: 'Le notifiche funzionano! Il promemoria vero arriva alle 20:30, se non hai ancora scritto.' };
  const concept = conceptTitle ? `oggi tocca a «${conceptTitle}»` : 'la sfida di oggi ti aspetta';
  const body = streak > 0
    ? `Non perdere lo streak di ${streak} ${streak === 1 ? 'giorno' : 'giorni'}: ${concept}.`
    : `${concept[0].toUpperCase() + concept.slice(1)}. Hai tempo fino a mezzanotte.`;
  return { title: '⚔️ The Arena', body };
}

// Logica principale. `api` parla con Supabase, `send` invia la notifica: nei test vengono simulati.
export async function run({ api, send, concepts, now = new Date(), mode = 'auto', log = console.log }) {
  const { day: today, time } = romeNow(now);
  const test = mode === 'test';
  if (!test && time < SEND_FROM) { log(`Ore ${time} in Italia: troppo presto, nessun invio.`); return { sent: 0, skipped: 'early' }; }

  const subs = await api('GET', 'push_subscriptions?select=*');
  log(`${subs.length} dispositivi iscritti.`);
  const byUser = {};
  for (const s of subs) (byUser[s.user_id] ||= []).push(s);

  let sent = 0, removed = 0, errors = 0;
  for (const [userId, userSubs] of Object.entries(byUser)) {
    let message;
    if (test) {
      message = buildMessage({ test: true });
    } else {
      const since = new Date(now.getTime() - 400 * 864e5).toISOString();
      const entries = await api('GET', `entries?select=created_at&user_id=eq.${userId}&created_at=gte.${since}`);
      const days = new Set(entries.map(e => romeDay(e.created_at)));
      if (days.has(today)) { log(`Utente ${userId.slice(0, 8)}: entry già scritta oggi.`); continue; }
      const pending = userSubs.filter(s => s.last_reminder !== today);
      if (!pending.length) { log(`Utente ${userId.slice(0, 8)}: promemoria già inviato oggi.`); continue; }
      const [dl] = await api('GET', `daily_log?select=concept_id&user_id=eq.${userId}&date=eq.${today}`);
      const conceptTitle = dl ? concepts.find(c => c.id === dl.concept_id)?.t : null;
      message = buildMessage({ streak: streakUntilYesterday(days, today), conceptTitle });
      userSubs.splice(0, userSubs.length, ...pending);
    }

    for (const s of userSubs) {
      try {
        await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ ...message, url: './?scrivi=1' }));
        sent++;
        if (!test) await api('PATCH', `push_subscriptions?id=eq.${s.id}`, { last_reminder: today });
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          // Dispositivo non più valido (app disinstallata o permesso revocato): lo rimuovo
          await api('DELETE', `push_subscriptions?id=eq.${s.id}`); removed++;
        } else { errors++; log(`Errore invio a ${s.id}: ${err.statusCode || ''} ${err.body || err.message}`); }
      }
    }
  }
  log(`Inviate: ${sent} · dispositivi rimossi: ${removed} · errori: ${errors}`);
  return { sent, removed, errors };
}

// ── Esecuzione reale (GitHub Actions) ──
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = k => { const v = process.env[k]; if (!v) throw new Error(`Variabile mancante: ${k}`); return v; };
  const { default: webpush } = await import('web-push');
  const URL_ = env('SUPABASE_URL'), KEY = env('SUPABASE_SERVICE_KEY');
  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));

  const api = async (method, path, body) => {
    const r = await fetch(`${URL_}/rest/v1/${path}`, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }
    });
    if (!r.ok) throw new Error(`Supabase ${method} ${path.split('?')[0]}: ${r.status} ${await r.text()}`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
  const send = (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 4 * 3600, urgency: 'high' });
  const concepts = JSON.parse(readFileSync(new URL('../concepts.json', import.meta.url)));

  const res = await run({ api, send, concepts, mode: process.env.MODE || 'auto' });
  if (res.errors) process.exit(1);   // così GitHub ti avvisa via email se qualcosa non va
}
