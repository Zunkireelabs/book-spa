-- Rollback of migration 524 (ZNLY-791): drop assign_combo_line and get_combo_steps, restore the 449 body of enforce_therapist_for_active_bookings, delete the ledger row.
BEGIN;
DROP FUNCTION IF EXISTS public.assign_combo_line(uuid, jsonb, text);
DROP FUNCTION IF EXISTS public.get_combo_steps(uuid);

CREATE OR REPLACE FUNCTION public.enforce_therapist_for_active_bookings()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('app.copy_sync', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('In-Progress', 'Completed')
     AND NEW.therapist_id IS NULL
     AND COALESCE((SELECT r.requires_therapist FROM rooms r WHERE r.id = NEW.room_id), true) THEN
    RAISE EXCEPTION
      'THERAPIST_REQUIRED: Bookings with status "%" must have a therapist assigned.',
      NEW.status
      USING ERRCODE = 'P0003';
  END IF;
  RETURN NEW;
END;
$function$;

DELETE FROM public.schema_migrations WHERE version = '524';
NOTIFY pgrst, 'reload schema';
COMMIT;
