-- Iscrizioni alle notifiche push (una riga per dispositivo)
create table push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users on delete cascade not null,
  endpoint text not null unique,          -- "indirizzo" del dispositivo presso Apple/Google
  p256dh text not null,                   -- chiavi di cifratura del dispositivo
  auth text not null,
  last_reminder date,                     -- ultimo promemoria inviato (evita doppi invii)
  created_at timestamp with time zone default now()
);

alter table push_subscriptions enable row level security;

-- Ognuno vede e gestisce solo i propri dispositivi.
-- Lo script serale usa la chiave service_role, che è al di sopra di queste regole.
create policy "Iscrizioni personali" on push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
