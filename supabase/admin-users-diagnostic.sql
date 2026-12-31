-- REHOBOTH BUSINESS CONTROL
-- Diagnostic en lecture seule avant activation de l'administration des utilisateurs.
-- À exécuter dans Supabase > SQL Editor. Ce script ne modifie aucune donnée.

-- 1) Colonnes réelles de la table des membres.
SELECT
  table_schema,
  table_name,
  ordinal_position,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'organization_members'
ORDER BY ordinal_position;

-- 2) Contraintes et valeurs autorisées pour les rôles.
SELECT
  c.conname AS constraint_name,
  pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'organization_members'
ORDER BY c.conname;

-- 3) Tables pouvant porter les affectations utilisateurs / secteurs / sites.
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
  AND (
    table_name ILIKE '%member%'
    OR table_name ILIKE '%user%'
    OR table_name ILIKE '%permission%'
    OR table_name ILIKE '%access%'
    OR table_name ILIKE '%business_unit%'
    OR table_name ILIKE '%site%'
  )
ORDER BY table_name;

-- 4) Colonnes des tables d'affectation détectées.
SELECT
  table_name,
  ordinal_position,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    table_name ILIKE '%member%'
    OR table_name ILIKE '%user%'
    OR table_name ILIKE '%permission%'
    OR table_name ILIKE '%access%'
    OR table_name ILIKE '%business_unit%'
    OR table_name ILIKE '%site%'
  )
ORDER BY table_name, ordinal_position;

-- 5) Politiques RLS liées aux membres et aux affectations.
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (
    tablename ILIKE '%member%'
    OR tablename ILIKE '%user%'
    OR tablename ILIKE '%permission%'
    OR tablename ILIKE '%access%'
    OR tablename ILIKE '%business_unit%'
    OR tablename ILIKE '%site%'
  )
ORDER BY tablename, policyname;

-- 6) Fonctions de sécurité existantes pouvant être réutilisées.
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  pg_get_function_result(p.oid) AS return_type,
  p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND (
    p.proname ILIKE '%org%'
    OR p.proname ILIKE '%member%'
    OR p.proname ILIKE '%user%'
    OR p.proname ILIKE '%access%'
    OR p.proname ILIKE '%site%'
  )
ORDER BY p.proname, arguments;
