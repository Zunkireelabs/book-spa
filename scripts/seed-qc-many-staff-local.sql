-- LOCAL DB ONLY (docker supabase_db_zenly-local). Adds 6 "QC Demo" staff to Sami's QC Beauty and a full day (today) of mixed bookings
-- for each, to see the calendar with 8 staff. Idempotent. Remove: delete bookings with customer_name like 'QC Demo %', then therapists named 'QC Demo %'.
DO $seed$
DECLARE
  v_org uuid; v_br uuid; v_admin uuid; v_today date := (now() at time zone 'Asia/Kathmandu')::date;
  v_svcs uuid[]; t record; k int; i int := 0; v_st time; v_sid uuid; v_dur int; v_name text; v_stat text; v_pay text; v_amt numeric; v_paid numeric; v_bid uuid; d int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE slug = 'samis-qc') OR NOT EXISTS (SELECT 1 FROM users WHERE email LIKE '%@smoke.test' AND role = 'admin') THEN
    RAISE EXCEPTION 'refusing: not the local QC database';
  END IF;
  SELECT id INTO v_org FROM organizations WHERE slug = 'samis-qc';
  SELECT id INTO v_br FROM branches WHERE org_id = v_org ORDER BY created_at LIMIT 1;
  SELECT id INTO v_admin FROM users WHERE email = 'admin@samis.test';
  SELECT array_agg(id ORDER BY name) INTO v_svcs FROM services WHERE org_id = v_org AND coalesce(is_addon,false) = false AND coalesce(price_type,'fixed') = 'fixed';

  INSERT INTO therapists (org_id, branch_id, name, gender, position)
  SELECT v_org, v_br, n, g, 'Beautician' FROM (VALUES ('QC Demo Asha','Female'),('QC Demo Bikash','Male'),('QC Demo Chandra','Female'),('QC Demo Deepak','Male'),('QC Demo Elina','Female'),('QC Demo Farhan','Male')) x(n,g)
  WHERE NOT EXISTS (SELECT 1 FROM therapists WHERE branch_id = v_br AND name = x.n);

  FOR t IN SELECT id, name FROM therapists WHERE branch_id = v_br AND name LIKE 'QC Demo %' ORDER BY name LOOP
    i := i + 1;
    FOR d IN 0..6 LOOP
      IF NOT EXISTS (SELECT 1 FROM therapist_working_hours WHERE therapist_id = t.id AND day_of_week = d) THEN
        INSERT INTO therapist_working_hours (therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off) VALUES (t.id, v_br, d, '09:00', '19:00', d = 6);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM bookings WHERE therapist_id = t.id) THEN CONTINUE; END IF;
    FOR k IN 0..5 LOOP
      v_st := time '09:00' + ((k * 100 + (i * 10) % 40) || ' minutes')::interval;
      v_sid := v_svcs[1 + ((i + k) % array_length(v_svcs, 1))];
      SELECT duration_minutes, price_npr INTO v_dur, v_amt FROM services WHERE id = v_sid;
      v_name := 'QC Demo ' || (ARRAY['Anju','Bimal','Chitra','Dawa','Esha','Gita','Hari','Isha','Jiwan','Kiran'])[1 + ((i * 3 + k) % 10)] || ' ' || (ARRAY['Rai','Gurung','Thapa','Lama','Shrestha'])[1 + ((i + k * 2) % 5)];
      v_stat := (ARRAY['Completed','Completed','Completed','Cancelled','Confirmed','Pending'])[1 + ((k + i) % 6)];
      v_pay := CASE WHEN v_stat = 'Completed' AND (i + k) % 2 = 0 THEN 'paid' ELSE 'unpaid' END;
      v_paid := CASE WHEN v_pay = 'paid' THEN v_amt ELSE 0 END;
      INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime,
        status, payment_status, base_amount, final_amount, service_name_snapshot, therapist_name_snapshot, created_by)
      VALUES (v_br, NULL, v_sid, t.id, v_name, '98011' || lpad((i * 100 + k)::text, 5, '0'), v_today, v_st, v_st + (v_dur || ' minutes')::interval,
        ((v_today + v_st) at time zone 'Asia/Kathmandu'), ((v_today + v_st + (v_dur || ' minutes')::interval) at time zone 'Asia/Kathmandu'),
        v_stat::booking_status, v_pay, v_amt, v_amt, (SELECT name FROM services WHERE id = v_sid), t.name, v_admin) RETURNING id INTO v_bid;
      IF v_paid > 0 THEN INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (v_bid, v_paid, 'Cash', v_admin); END IF;
    END LOOP;
  END LOOP;

  -- every demo booking belongs to a real customer record (so "Add service" locks to the client and lists their services)
  INSERT INTO customers (org_id, branch_id, full_name, phone)
  SELECT DISTINCT v_org, v_br, b.customer_name, b.customer_phone FROM bookings b
  WHERE b.branch_id = v_br AND b.customer_name LIKE 'QC Demo %' AND b.customer_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.org_id = v_org AND c.phone = b.customer_phone);
  UPDATE bookings b SET customer_id = c.id FROM customers c
  WHERE b.branch_id = v_br AND b.customer_name LIKE 'QC Demo %' AND b.customer_id IS NULL AND c.org_id = v_org AND c.phone = b.customer_phone;
END
$seed$;

-- ---- round 2: long services + a dense day per staff (back-to-back runs, gaps, 90-180 min services). Skips any slot the staff already has. ----
DO $seed2$
DECLARE
  v_org uuid; v_br uuid; v_admin uuid; v_today date := (now() at time zone 'Asia/Kathmandu')::date; v_now time := (now() at time zone 'Asia/Kathmandu')::time;
  v_svcs uuid[]; t record; i int := 0; k int; v_t time; v_end time; v_sid uuid; v_dur int; v_amt numeric; v_svcname text; v_stat text; v_pay text; v_paid numeric; v_bid uuid; v_cname text; v_cust uuid; v_phone text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE slug = 'samis-qc') OR NOT EXISTS (SELECT 1 FROM users WHERE email LIKE '%@smoke.test' AND role = 'admin') THEN
    RAISE EXCEPTION 'refusing: not the local QC database';
  END IF;
  SELECT id INTO v_org FROM organizations WHERE slug = 'samis-qc';
  SELECT id INTO v_br FROM branches WHERE org_id = v_org ORDER BY created_at LIMIT 1;
  SELECT id INTO v_admin FROM users WHERE email = 'admin@samis.test';
  INSERT INTO services (org_id, name, duration_minutes, price_npr, category, price_type, requires_therapist)
  SELECT v_org, n, dur, p, c, 'fixed', true FROM (VALUES ('QC Gel Manicure',45,900,'Nails'),('QC Hydra Facial',60,2500,'Facial'),('QC Full Body Wax',75,3200,'Waxing'),
    ('QC Hair Colour',120,6000,'Hair'),('QC Keratin Treatment',150,9000,'Hair'),('QC Bridal Makeup',180,12000,'Bridal')) x(n,dur,p,c)
  WHERE NOT EXISTS (SELECT 1 FROM services WHERE org_id = v_org AND name = x.n);
  SELECT array_agg(id ORDER BY duration_minutes, name) INTO v_svcs FROM services WHERE org_id = v_org AND coalesce(is_addon,false) = false AND price_type = 'fixed';

  FOR t IN SELECT id, name FROM therapists WHERE branch_id = v_br AND name LIKE 'QC Demo %' ORDER BY name LOOP
    i := i + 1; k := 0; v_t := time '09:00' + ((i * 5) || ' minutes')::interval;
    WHILE v_t < time '18:30' LOOP
      v_sid := v_svcs[1 + ((i * 2 + k * 3) % array_length(v_svcs, 1))];
      SELECT duration_minutes, price_npr, name INTO v_dur, v_amt, v_svcname FROM services WHERE id = v_sid;
      v_end := v_t + (v_dur || ' minutes')::interval;
      EXIT WHEN v_end > time '19:00' OR v_end < v_t;
      IF NOT EXISTS (SELECT 1 FROM bookings WHERE therapist_id = t.id AND date = v_today AND status NOT IN ('Cancelled') AND start_time < v_end AND end_time > v_t) THEN
        v_stat := CASE WHEN v_end <= v_now THEN (ARRAY['Completed','Completed','Completed','Completed','No Show','Cancelled'])[1 + ((i + k) % 6)]
                       WHEN v_t <= v_now THEN 'In-Progress' WHEN (i + k) % 3 = 0 THEN 'Pending' ELSE 'Confirmed' END;
        v_pay := CASE WHEN v_stat = 'Completed' AND (i + k) % 3 <> 0 THEN 'paid' ELSE 'unpaid' END;
        v_paid := CASE WHEN v_pay = 'paid' THEN v_amt ELSE 0 END;
        v_cname := 'QC Demo ' || (ARRAY['Maya','Nisha','Olivia','Pema','Rita','Sunita','Tashi','Uma','Vimala','Yashoda'])[1 + ((i + k * 3) % 10)] || ' ' || (ARRAY['Basnet','Karki','Magar','Tamang','Joshi'])[1 + ((i * 2 + k) % 5)];
        v_phone := '98022' || lpad((i * 100 + k)::text, 5, '0');
        SELECT id INTO v_cust FROM customers WHERE org_id = v_org AND phone = v_phone;
        IF v_cust IS NULL THEN INSERT INTO customers (org_id, branch_id, full_name, phone) VALUES (v_org, v_br, v_cname, v_phone) RETURNING id INTO v_cust; END IF;
        INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, customer_id, date, start_time, end_time, start_datetime, end_datetime,
          status, payment_status, base_amount, final_amount, service_name_snapshot, therapist_name_snapshot, created_by)
        VALUES (v_br, NULL, v_sid, t.id, v_cname, v_phone, v_cust, v_today, v_t, v_end,
          ((v_today + v_t) at time zone 'Asia/Kathmandu'), ((v_today + v_end) at time zone 'Asia/Kathmandu'),
          v_stat::booking_status, v_pay, v_amt, v_amt, v_svcname, t.name, v_admin) RETURNING id INTO v_bid;
        IF v_paid > 0 THEN INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (v_bid, v_paid, 'Cash', v_admin); END IF;
      END IF;
      -- back-to-back most of the time, a gap now and then
      v_t := v_end + ((ARRAY[0,0,15,0,30,0,0,45])[1 + ((i + k) % 8)] || ' minutes')::interval;
      k := k + 1;
    END LOOP;
  END LOOP;
END
$seed2$;

-- ---- round 3: 1-2 long (90-180 min) services per staff in the gaps (run after clearing unpaid midday demo bookings if the day is too full) ----
DO $long$
DECLARE
  v_org uuid; v_br uuid; v_admin uuid; v_today date := (now() at time zone 'Asia/Kathmandu')::date; v_now time := (now() at time zone 'Asia/Kathmandu')::time;
  t record; i int := 0; r record; v_t time; v_end time; v_stat text; v_pay text; v_paid numeric; v_bid uuid; v_cust uuid; v_phone text; v_name text; n_done int; m int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE slug = 'samis-qc') OR NOT EXISTS (SELECT 1 FROM users WHERE email LIKE '%@smoke.test' AND role = 'admin') THEN RAISE EXCEPTION 'refusing: not the local QC database'; END IF;
  SELECT id INTO v_org FROM organizations WHERE slug = 'samis-qc';
  SELECT id INTO v_br FROM branches WHERE org_id = v_org ORDER BY created_at LIMIT 1;
  SELECT id INTO v_admin FROM users WHERE email = 'admin@samis.test';
  FOR t IN SELECT id, name FROM therapists WHERE branch_id = v_br AND name LIKE 'QC Demo %' ORDER BY name LOOP
    i := i + 1; n_done := 0;
    FOR r IN SELECT id, name, duration_minutes d, price_npr p FROM services WHERE org_id = v_org AND duration_minutes >= 90 AND price_type = 'fixed' ORDER BY (duration_minutes + i * 30) % 120, name LOOP
      EXIT WHEN n_done >= 2;
      FOR m IN 0..40 LOOP
        v_t := time '09:00' + ((m * 15) || ' minutes')::interval; v_end := v_t + (r.d || ' minutes')::interval;
        EXIT WHEN v_end > time '19:00';
        IF NOT EXISTS (SELECT 1 FROM bookings WHERE therapist_id = t.id AND date = v_today AND status <> 'Cancelled' AND start_time < v_end AND end_time > v_t) THEN
          v_stat := CASE WHEN v_end <= v_now THEN 'Completed' WHEN v_t <= v_now THEN 'In-Progress' WHEN i % 2 = 0 THEN 'Pending' ELSE 'Confirmed' END;
          v_pay := CASE WHEN v_stat = 'Completed' AND i % 2 = 1 THEN 'paid' ELSE 'unpaid' END; v_paid := CASE WHEN v_pay = 'paid' THEN r.p ELSE 0 END;
          v_name := 'QC Demo Long ' || (ARRAY['Ang','Binita','Chimi','Dechen','Ela','Fulmaya'])[1 + ((i + n_done) % 6)]; v_phone := '98055' || lpad((i * 10 + n_done)::text, 5, '0');
          INSERT INTO customers (org_id, branch_id, full_name, phone) VALUES (v_org, v_br, v_name, v_phone) RETURNING id INTO v_cust;
          INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, customer_id, date, start_time, end_time, start_datetime, end_datetime,
            status, payment_status, base_amount, final_amount, service_name_snapshot, therapist_name_snapshot, created_by)
          VALUES (v_br, NULL, r.id, t.id, v_name, v_phone, v_cust, v_today, v_t, v_end, ((v_today + v_t) at time zone 'Asia/Kathmandu'), ((v_today + v_end) at time zone 'Asia/Kathmandu'),
            v_stat::booking_status, v_pay, r.p, r.p, r.name, t.name, v_admin) RETURNING id INTO v_bid;
          IF v_paid > 0 THEN INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (v_bid, v_paid, 'Cash', v_admin); END IF;
          n_done := n_done + 1; EXIT;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END
$long$;

-- ---- round 4: 7 unassigned bookings (no staff) + fill each staff's free gaps (>=45 min) with a short service ----
DO $r4$
DECLARE
  v_org uuid; v_br uuid; v_admin uuid; v_today date := (now() at time zone 'Asia/Kathmandu')::date; v_now time := (now() at time zone 'Asia/Kathmandu')::time;
  t record; s record; i int := 0; k int; m int; v_t time; v_end time; v_stat text; v_cust uuid; v_phone text; v_name text; v_tid uuid; v_tname text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE slug = 'samis-qc') OR NOT EXISTS (SELECT 1 FROM users WHERE email LIKE '%@smoke.test' AND role = 'admin') THEN RAISE EXCEPTION 'refusing: not the local QC database'; END IF;
  SELECT id INTO v_org FROM organizations WHERE slug = 'samis-qc';
  SELECT id INTO v_br FROM branches WHERE org_id = v_org ORDER BY created_at LIMIT 1;
  SELECT id INTO v_admin FROM users WHERE email = 'admin@samis.test';
  -- k = 0..6 are unassigned; k = 7.. are per-staff gap fillers (one per staff, plus a second pass)
  FOR k IN 0..6 LOOP
    SELECT id, name, duration_minutes d, price_npr p INTO s FROM services WHERE org_id = v_org AND price_type = 'fixed' AND coalesce(is_addon,false) = false AND duration_minutes <= 90 ORDER BY name OFFSET (k % 4) LIMIT 1;
    v_t := time '09:30' + ((k * 75) || ' minutes')::interval; v_end := v_t + (s.d || ' minutes')::interval;
    v_stat := CASE WHEN v_end <= v_now THEN 'Completed' WHEN v_t <= v_now THEN 'In-Progress' WHEN k % 2 = 0 THEN 'Pending' ELSE 'Confirmed' END;
    v_name := 'QC Demo Unassigned ' || (ARRAY['Ang','Bina','Chhiring','Dolma','Emi','Fulmaya','Gyalmo'])[k + 1]; v_phone := '98066' || lpad(k::text, 5, '0');
    SELECT id INTO v_cust FROM customers WHERE org_id = v_org AND phone = v_phone;
    IF v_cust IS NULL THEN INSERT INTO customers (org_id, branch_id, full_name, phone) VALUES (v_org, v_br, v_name, v_phone) RETURNING id INTO v_cust; END IF;
    IF NOT EXISTS (SELECT 1 FROM bookings WHERE customer_phone = v_phone AND date = v_today) THEN
      INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, customer_id, date, start_time, end_time, start_datetime, end_datetime,
        status, payment_status, base_amount, final_amount, service_name_snapshot, therapist_name_snapshot, created_by)
      VALUES (v_br, NULL, s.id, NULL, v_name, v_phone, v_cust, v_today, v_t, v_end, ((v_today + v_t) at time zone 'Asia/Kathmandu'), ((v_today + v_end) at time zone 'Asia/Kathmandu'),
        v_stat::booking_status, 'unpaid', s.p, s.p, s.name, NULL, v_admin);
    END IF;
  END LOOP;

  FOR t IN SELECT id, name FROM therapists WHERE branch_id = v_br AND name LIKE 'QC Demo %' ORDER BY name LOOP
    i := i + 1;
    FOR s IN SELECT id, name, duration_minutes d, price_npr p FROM services WHERE org_id = v_org AND price_type = 'fixed' AND coalesce(is_addon,false) = false AND duration_minutes BETWEEN 45 AND 75 ORDER BY (duration_minutes + i) % 3, name LOOP
      FOR m IN 0..40 LOOP
        v_t := time '09:00' + ((m * 15) || ' minutes')::interval; v_end := v_t + (s.d || ' minutes')::interval;
        EXIT WHEN v_end > time '19:00';
        IF NOT EXISTS (SELECT 1 FROM bookings WHERE therapist_id = t.id AND date = v_today AND status <> 'Cancelled' AND start_time < v_end AND end_time > v_t) THEN
          v_stat := CASE WHEN v_end <= v_now THEN 'Completed' WHEN v_t <= v_now THEN 'In-Progress' WHEN i % 2 = 0 THEN 'Pending' ELSE 'Confirmed' END;
          v_name := 'QC Demo Gap ' || (ARRAY['Hema','Indu','Jyoti','Kamala','Laxmi','Mina'])[1 + (i % 6)] || ' ' || (m); v_phone := '98077' || lpad((i * 100 + m)::text, 5, '0');
          INSERT INTO customers (org_id, branch_id, full_name, phone) VALUES (v_org, v_br, v_name, v_phone) RETURNING id INTO v_cust;
          INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, customer_id, date, start_time, end_time, start_datetime, end_datetime,
            status, payment_status, base_amount, final_amount, service_name_snapshot, therapist_name_snapshot, created_by)
          VALUES (v_br, NULL, s.id, t.id, v_name, v_phone, v_cust, v_today, v_t, v_end, ((v_today + v_t) at time zone 'Asia/Kathmandu'), ((v_today + v_end) at time zone 'Asia/Kathmandu'),
            v_stat::booking_status, 'unpaid', s.p, s.p, s.name, t.name, v_admin);
          EXIT; -- one filler per service per staff
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END
$r4$;
