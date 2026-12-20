-- REHOBOTH BUSINESS CONTROL
-- Migration multidevise USD/CDF
-- A executer une seule fois dans Supabase SQL Editor.
-- Taux exprime en CDF pour 1 USD. Les anciennes ecritures restent en USD
-- et conservent un taux NULL, car leur taux historique n'est pas connu.

BEGIN;

ALTER TABLE public.accounting_entries
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD';

ALTER TABLE public.accounting_entries
  ADD COLUMN IF NOT EXISTS exchange_rate_cdf_per_usd numeric(18,6);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.accounting_entries'::regclass
      AND conname = 'accounting_entries_currency_check'
  ) THEN
    ALTER TABLE public.accounting_entries
      ADD CONSTRAINT accounting_entries_currency_check
      CHECK (currency IN ('USD', 'CDF'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.accounting_entries'::regclass
      AND conname = 'accounting_entries_exchange_rate_check'
  ) THEN
    ALTER TABLE public.accounting_entries
      ADD CONSTRAINT accounting_entries_exchange_rate_check
      CHECK (
        exchange_rate_cdf_per_usd IS NULL
        OR exchange_rate_cdf_per_usd > 0
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.guard_accounting_entry_currency()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.currency NOT IN ('USD', 'CDF') THEN
    RAISE EXCEPTION 'Devise non autorisee. Utilisez USD ou CDF.';
  END IF;

  IF NEW.exchange_rate_cdf_per_usd IS NULL
     OR NEW.exchange_rate_cdf_per_usd <= 0 THEN
    RAISE EXCEPTION
      'Le taux CDF pour 1 USD doit etre renseigne et strictement positif.';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS accounting_entry_currency_guard
  ON public.accounting_entries;

CREATE TRIGGER accounting_entry_currency_guard
BEFORE INSERT OR UPDATE ON public.accounting_entries
FOR EACH ROW
EXECUTE FUNCTION public.guard_accounting_entry_currency();

COMMENT ON COLUMN public.accounting_entries.currency IS
  'Devise d origine de tous les montants des lignes: USD ou CDF.';

COMMENT ON COLUMN public.accounting_entries.exchange_rate_cdf_per_usd IS
  'Taux historique applique a cette ecriture, en CDF pour 1 USD. NULL sur les anciennes ecritures dont le taux historique est inconnu.';

COMMIT;
