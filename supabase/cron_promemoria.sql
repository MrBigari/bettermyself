-- Promemoria serale: Supabase fa partire il controllo su GitHub all'orario esatto.
-- Lo scheduler di GitHub ("schedule") è inaffidabile sui repo poco attivi: le esecuzioni
-- arrivavano con ~13 ore di ritardo, la mattina dopo, e lo script giustamente non inviava nulla.

-- 1. Estensioni per gli orari programmati (pg_cron) e le chiamate web (pg_net)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2. Token GitHub custodito cifrato nel Vault di Supabase (sostituisci il testo tra apici)
select vault.create_secret('INCOLLA_QUI_IL_TOKEN_GITHUB', 'github_token');

-- 3. Funzione che avvia il workflow "Promemoria serale" (mode: 'auto' = controllo normale, 'test' = notifica di prova)
create or replace function public.lancia_promemoria(mode text default 'auto')
returns bigint language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://api.github.com/repos/MrBigari/bettermyself/actions/workflows/promemoria.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_token'),
      'Accept', 'application/vnd.github+json',
      'User-Agent', 'the-arena',
      'Content-Type', 'application/json'),
    body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('mode', mode))
  );
$$;
-- Nessuno dall'app può chiamarla: solo il database stesso
revoke execute on function public.lancia_promemoria(text) from public, anon, authenticated;

-- 4. Orari (UTC): 18:30 = 20:30 con l'ora legale, 19:30 = 20:30 con l'ora solare.
--    Lo script invia solo dopo le 20:00 italiane e una volta sola, quindi i due orari non creano doppioni.
select cron.schedule('promemoria-ora-legale', '30 18 * * *', $$ select public.lancia_promemoria('auto') $$);
select cron.schedule('promemoria-ora-solare', '30 19 * * *', $$ select public.lancia_promemoria('auto') $$);
