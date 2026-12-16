-- 0014_nomenclature_sh.sql
-- Qualifier, outil 04 « Tarif & SH » (notes explicatives de Bruxelles et avis de l’OMD) (/modules/tarif-sh).
-- Tables de consultation + protection anti-extraction : lecture par le serveur uniquement, un passage par appel,
-- quotas et journal (voir pages/api/nomenclature/[...chemin].ts). Les données (1 517 notes, 1 972 décisions)
-- ont été chargées le 2026-12-16 ; les fichiers sources ne sont pas conservés dans ce dépôt public.

-- Notes explicatives du Système harmonisé (OMD) — table de consultation pour Import-eXPert
-- Source : Notes explicatives du Système harmonisé de désignation et de codification des marchandises (Organisation mondiale des douanes, Bruxelles) — version française publiée par l'Office fédéral de la douane et de la sécurité des frontières (OFDF, Suisse). Notes explicatives nationales suisses retirées.

create table if not exists public.notes_explicatives_sh (
  id            bigserial primary key,
  type          text not null check (type in ('section','chapitre','position','sous_position')),
  section       text not null,           -- chiffre romain (I à XXI)
  chapitre      smallint,                -- 1 à 97
  code          text,                    -- '01', '0101', '0101.21' ou '0102.21, 31'
  position      text,                    -- position parente (pour les sous-positions)
  libelle       text,
  texte         text not null,           -- texte léger : paragraphes, listes, sous-titres '### '
  edition       date,                    -- date d'état la plus récente du chapitre
  ordre         integer not null,
  recherche     tsvector generated always as (
                  setweight(to_tsvector('french', coalesce(code,'') || ' ' || coalesce(libelle,'')), 'A') ||
                  setweight(to_tsvector('french', texte), 'B')) stored
);
create index if not exists nesh_code_idx on public.notes_explicatives_sh (code);
create index if not exists nesh_chapitre_idx on public.notes_explicatives_sh (chapitre, ordre);
create index if not exists nesh_recherche_idx on public.notes_explicatives_sh using gin (recherche);

alter table public.notes_explicatives_sh enable row level security;

-- Décisions de classement internationales (OMD + Suisse) — référence pour Import-eXPert
-- Table distincte de public.decisions_classement (décisions marocaines issues des circulaires ADII).
-- Source : Décisions de classement des marchandises — Office fédéral de la douane et de la sécurité des frontières (OFDF, Suisse), mise à jour du 1er octobre 2026. Les décisions de référence 710108… reprennent les avis de classement du Comité du Système harmonisé de l'OMD; les autres sont des décisions nationales suisses.

create table if not exists public.decisions_classement_internationales (
  id              bigserial primary key,
  source          text not null check (source in ('OMD','Suisse')),
  reference       text not null unique,
  designation     text not null,
  description     text,
  mots_cles       text,                 -- séparés par ' / '
  tarif_ch        text,                 -- code(s) tels qu'ils figurent dans le tarif suisse (8 chiffres)
  sh6             text[] not null default '{}',  -- sous-positions SH à 6 chiffres (communes au Maroc)
  positions       text[] not null default '{}',  -- positions SH à 4 chiffres
  chapitres       smallint[] not null,
  edition         date,
  mention_suisse  boolean not null default false, -- le texte renvoie au droit ou au tarif suisse
  recherche       tsvector generated always as (
                    setweight(to_tsvector('french', designation), 'A') ||
                    setweight(to_tsvector('french', coalesce(mots_cles,'')), 'A') ||
                    setweight(to_tsvector('french', coalesce(description,'')), 'B')) stored
);
create index if not exists dci_positions_idx on public.decisions_classement_internationales using gin (positions);
create index if not exists dci_sh6_idx on public.decisions_classement_internationales using gin (sh6);
create index if not exists dci_recherche_idx on public.decisions_classement_internationales using gin (recherche);

alter table public.decisions_classement_internationales enable row level security;

-- Anti-scraping : Notes explicatives du SH et décisions de classement internationales
--
-- Principe :
--   1. Plus aucune lecture directe des tables par le navigateur (anon / authenticated).
--   2. Le site n'obtient qu'UN passage par appel (une position, des considérations générales, une décision),
--      via des fonctions appelables uniquement par le serveur (service_role, route API Next.js).
--   3. Chaque appel est journalisé et compté par client (utilisateur connecté ou empreinte IP hachée) :
--      au-delà du quota, la fonction renvoie {"erreur":"quota"}, traduit en HTTP 429 par la route API.
--   4. Les sommaires (codes et libellés, sans texte) sont servis en fichiers statiques par la route API.

-- 1. Fermer l'accès direct ---------------------------------------------------
drop policy if exists "lecture notes explicatives" on public.notes_explicatives_sh;
drop policy if exists "lecture decisions internationales" on public.decisions_classement_internationales;
alter table public.notes_explicatives_sh enable row level security;
alter table public.decisions_classement_internationales enable row level security;
revoke all on public.notes_explicatives_sh from anon, authenticated;
revoke all on public.decisions_classement_internationales from anon, authenticated;

-- 2. Journal des consultations --------------------------------------------------
create table if not exists public.nomenclature_acces (
  id         bigserial primary key,
  client     text not null,          -- 'u:<uuid>' pour un utilisateur connecté, 'ip:<sha256>' sinon
  ressource  text not null,          -- ex. 'position:0404', 'decision:710108.24.2024.6'
  vu_le      timestamptz not null default now()
);
create index if not exists nomenclature_acces_client_idx on public.nomenclature_acces (client, vu_le desc);
alter table public.nomenclature_acces enable row level security;
revoke all on public.nomenclature_acces from anon, authenticated;

-- Clients bloqués (blocage automatique ou manuel)
create table if not exists public.nomenclature_blocage (
  client      text primary key,
  jusqu_au    timestamptz not null,
  motif       text
);
alter table public.nomenclature_blocage enable row level security;
revoke all on public.nomenclature_blocage from anon, authenticated;

-- 3. Contrôle de quota ----------------------------------------------------------
-- Quotas : visiteur 40 passages/heure et 120/jour ; abonné 300/heure et 1 500/jour.
-- Blocage 24 h si un client ouvre plus de 60 passages distincts en 10 minutes (lecture en rafale).
create or replace function public.nomenclature_quota(p_client text, p_abonne boolean, p_ressource text)
returns text language plpgsql security definer set search_path = public as $$
declare
  n_heure int; n_jour int; n_rafale int;
  lim_heure int := case when p_abonne then 300 else 40 end;
  lim_jour  int := case when p_abonne then 1500 else 120 end;
begin
  if p_client is null or length(p_client) < 8 then return 'client'; end if;
  if exists (select 1 from nomenclature_blocage where client = p_client and jusqu_au > now()) then
    return 'quota';
  end if;
  select count(*) filter (where vu_le > now() - interval '1 hour'),
         count(*),
         count(distinct ressource) filter (where vu_le > now() - interval '10 minutes')
    into n_heure, n_jour, n_rafale
    from nomenclature_acces
   where client = p_client and vu_le > now() - interval '1 day';
  if n_rafale >= 60 then
    insert into nomenclature_blocage (client, jusqu_au, motif)
    values (p_client, now() + interval '24 hours', 'lecture en rafale')
    on conflict (client) do update set jusqu_au = excluded.jusqu_au, motif = excluded.motif;
    return 'quota';
  end if;
  if n_heure >= lim_heure or n_jour >= lim_jour then return 'quota'; end if;
  insert into nomenclature_acces (client, ressource) values (p_client, p_ressource);
  return 'ok';
end $$;

-- 4. Un passage par appel ---------------------------------------------------------
create or replace function public.nomenclature_passage(p_client text, p_abonne boolean, p_type text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; q text;
begin
  if p_type = 'position' and p_code ~ '^\d{4}$' then
    select jsonb_build_object(
             'code', n.code, 'libelle', n.libelle, 'chapitre', n.chapitre,
             'edition', to_char(n.edition, 'FMDD.FMMM.YYYY'), 'texte', n.texte,
             'sous_positions', coalesce((select jsonb_agg(jsonb_build_object('codes', s.code, 'texte', s.texte) order by s.ordre)
                                           from notes_explicatives_sh s
                                          where s.type = 'sous_position' and s.position = n.code), '[]'::jsonb))
      into r from notes_explicatives_sh n where n.type = 'position' and n.code = p_code;
  elsif p_type = 'cg' and p_code ~ '^\d{2}$' then
    select jsonb_build_object('titre', libelle, 'texte', texte, 'edition', to_char(edition, 'FMDD.FMMM.YYYY'))
      into r from notes_explicatives_sh where type = 'chapitre' and code = p_code;
  elsif p_type = 'section' and p_code ~ '^[IVX]{1,5}$' then
    select jsonb_build_object('titre', libelle, 'texte', texte, 'edition', to_char(edition, 'FMDD.FMMM.YYYY'))
      into r from notes_explicatives_sh where type = 'section' and section = p_code;
  elsif p_type = 'decision' and p_code ~ '^\d{3,6}(\.\d{1,4}){2,4}$' then
    select jsonb_build_object(
             'reference', reference, 'source', source, 'designation', designation, 'description', description,
             'mots_cles', coalesce(string_to_array(mots_cles, ' / '), '{}'), 'tarif_ch', tarif_ch, 'sh6', sh6,
             'edition', to_char(edition, 'FMDD.FMMM.YYYY'), 'mention_suisse', mention_suisse)
      into r from decisions_classement_internationales where reference = p_code;
  else
    return '{"erreur":"requete"}'::jsonb;
  end if;
  if r is null then return '{"erreur":"absent"}'::jsonb; end if;
  q := nomenclature_quota(p_client, p_abonne, p_type || ':' || p_code);
  if q <> 'ok' then return jsonb_build_object('erreur', q); end if;
  return r;
end $$;

-- 5. Droits : seul le serveur (service_role) appelle ces fonctions --------------------------
revoke all on function public.nomenclature_quota(text, boolean, text) from public, anon, authenticated;
revoke all on function public.nomenclature_passage(text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.nomenclature_passage(text, boolean, text, text) to service_role;

-- 6. Purge du journal (30 jours), à planifier avec pg_cron si l'extension est active :
-- select cron.schedule('purge-nomenclature-acces', '17 3 * * *',
--   $$delete from public.nomenclature_acces where vu_le < now() - interval '30 days';
--     delete from public.nomenclature_blocage where jusqu_au < now();$$);
