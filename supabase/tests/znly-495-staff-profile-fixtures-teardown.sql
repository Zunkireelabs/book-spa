-- Removes exactly what znly-495-staff-profile-fixtures.sql added (LOCAL DB). Also removes a draft payroll run the golden generated for Dec 2026.
SET session_replication_role = replica;
DELETE FROM public.payroll_items WHERE payroll_run_id IN (SELECT id FROM public.payroll_runs WHERE id = '99999999-0000-4000-8000-0000000000b1' OR (branch_id IN ('b0000000-0000-0000-0000-000000000001', 'f495ef5b-b8a7-470c-b81a-e022c7b27ead') AND period_month = '2026-12-01' AND status = 'draft'));
DELETE FROM public.payroll_runs WHERE id = '99999999-0000-4000-8000-0000000000b1' OR (branch_id IN ('b0000000-0000-0000-0000-000000000001', 'f495ef5b-b8a7-470c-b81a-e022c7b27ead') AND period_month = '2026-12-01' AND status = 'draft');
DELETE FROM public.product_sales WHERE notes = 'zz-sp';
UPDATE public.therapists SET branch_id = 'b0000000-0000-0000-0000-000000000001' WHERE id = 'd0000000-0000-0000-0000-000000000002';
DELETE FROM public.staff_transfers WHERE id = '99999999-0000-4000-8000-0000000000a1';
DELETE FROM public.bookings WHERE booking_number LIKE 'BK-ZZ-SP-%';
DELETE FROM public.staff_compensation WHERE therapist_id IN ('d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002');
SET session_replication_role = origin;
