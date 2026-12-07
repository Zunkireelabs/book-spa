// Phase C: bookings (history + future), payments, tips. One transaction (caller owns it).
// Triggers are disabled with ALTER TABLE ... DISABLE TRIGGER inside the transaction (rolls back on error; the table lock
// blocks other writers until commit), every one re-enabled before COMMIT, and tgenabled='O' is asserted.
import { uuid5, normName, normRef } from './parse.js';
import { removeZennlyOnly, perDayCheck } from './freshawins.js';
import { addMin, kindsOf, skipReason, fieldPatch, splitInvoice, visitMatch, guardedOf } from './apply.js';

// why each is disabled: see the report. HISTORY = past rows; ALWAYS = every row.
export const ALWAYS = [
  ['bookings', 'trg_booking_snapshots', 'overwrites the duration/price snapshots with the MENU values; we store the Fresha appointment values'],
  ['bookings', 'trg_compute_datetimes', 'recomputes end from the menu duration; we need the real Fresha minutes'],
  ['bookings', 'trg_bookings_tier_reprice', 'would reprice; each booking keeps its exact Fresha price'],
  ['bookings', 'trg_notify_big_discount_fyi', 'no notifications for imported discounts'],
  ['bookings', 'trg_notify_new_online_booking', 'no notifications for imported bookings'],
];
// ZNLY-478: off only while the guarded apply loop runs, so a Completed booking's price/discount can be corrected to Fresha's (locked days are skipped by the guard).
export const CORRECT = [['bookings', 'trg_enforce_booking_immutability', 'closed bookings: only a price/discount correction to the Fresha value; a locked (closed) day is never touched']];
// The hidden catalog item every "sold on the bill, not named in the export" amount is recorded against (no stock, no commission, never offered for sale).
export const EXTRA_PRODUCT = 'Fresha bill item (not specified)';
export const HISTORY = [
  ['bookings', 'trg_therapist_guards_check', 'past rows: working-hours/leave guards do not apply to history'],
  ['booking_therapists', 'trg_booking_therapists_guards_check', 'same, junction side'],
];

// Triggers known on bookings/payments/booking_tips/booking_therapists (local schema with mig 424/425, plus payments.trg_audit_payments which only prod has:
// it writes an audit row per payment, harmless). Anything else is flagged. A disable-list trigger that is ABSENT on the target is skipped and reported.
export const KNOWN_TRIGGERS = new Set(`booking_therapists.trg_booking_therapist_room_capacity_check booking_therapists.trg_booking_therapists_guards_check booking_therapists.trg_booking_therapists_overlap bookings.bookings_normalize_phone bookings.trg_00_bookings_stamp_allows_overlap bookings.trg_advance_booking_window_check bookings.trg_audit_booking_changes bookings.trg_audit_bookings bookings.trg_booking_number bookings.trg_booking_snapshots bookings.trg_bookings_clear_acknowledgement bookings.trg_bookings_no_future_status bookings.trg_bookings_no_inactive_branch bookings.trg_bookings_require_phone bookings.trg_bookings_tier_reprice bookings.trg_compute_datetimes bookings.trg_compute_final_amount bookings.trg_enforce_booking_immutability bookings.trg_enforce_therapist_required bookings.trg_handle_booking_cancellation_refund bookings.trg_notify_big_discount_fyi bookings.trg_notify_new_online_booking bookings.trg_online_capacity_check bookings.trg_online_closed_date_check bookings.trg_room_capacity_check bookings.trg_sync_booking_therapists bookings.trg_therapist_guards_check bookings.trg_updated_at bookings.trg_zz_bookings_therapist_junction_overlap payments.trg_payment_update_booking_status payments.trg_audit_payments`.split(' '));

async function toggle(c, list, on) {
  for (const [tbl, trg] of list) await c.query(`alter table public.${tbl} ${on ? 'enable' : 'disable'} trigger ${trg}`);
}

// opts.apply: apply Fresha's changes to bookings that already exist (see apply.js for the guards); without it changes are only listed.
export const OVER_GUARD_REASON = 'Fresha import: booked in Fresha (Fresha wins)';
// 'OFF_SHIFT: Staff A's shift ends at 18:00' -> 'OFF_SHIFT'; a message without a CODE: prefix -> 'GUARD'
export const guardCode = (msg) => /^([A-Z][A-Z_]+):/.exec(msg || '')?.[1] ?? 'GUARD';
export const GONE_NOTE = 'Removed in Fresha (not in the 3 Dec export)';
export async function historyImport(c, t, plan, opts = {}) {
  const goneRefs = opts.goneRefs || [];
  const freshaWins = !!opts.freshaWins; // ZNLY-558 owner rule 7 Dec: Fresha is the only truth for this org (guards off except the keep-list)
  const apply = !!opts.apply; // guard: any audit row with a session user (the importer never has one, so its own writes have changed_by null) after opts.guardAfter
  const keepRaw = opts.keep || []; const keepRefs = new Set(keepRaw.filter((k) => k.startsWith('#')).map((k) => normRef(k))); const keepNos = keepRaw.filter((k) => !k.startsWith('#'));
  const r = { overridden: [], applied: [], skipped: [], moved: [], payDiffers: [], extras: [], extraMismatch: [], heldInvoices: [], kept: [], gone: [], inserted: 0, existing: 0, changed: [], failedFuture: [], payments: { inserted: 0, existing: 0, paisa: 0 }, tips: { inserted: 0, paisa: 0 }, notImported: [], disabled: [], absentTriggers: [], lockMs: null, orphanPayments: [] };
  if (t.flags.phone) throw new Error('organizations.require_customer_phone must be false before phase C');
  if (!t.flags.overlap) throw new Error('organizations.allow_staff_overlap must be true before phase C');

  const staffId = new Map((await c.query('select id, name from therapists where org_id=$1', [t.orgId])).rows.map((x) => [normName(x.name), x.id]));
  const svc = new Map((await c.query('select id, name, category from services where org_id=$1', [t.orgId])).rows.map((x) => [normName(x.name), x]));
  const cust = new Map((await c.query('select id, full_name, phone from customers where org_id=$1', [t.orgId])).rows.map((x) => [x.id, x]));
  // polite refusal: appointments for clients that are not in Zennly yet (a client added in Fresha after phase B)
  const missing = new Map();
  for (const l of plan.lines) if (l.customerFreshaId && !cust.has(uuid5(`${t.orgId}|client:${l.customerFreshaId}`))) missing.set(l.customerFreshaId, l.name);
  if (missing.size) {
    r.missingClients = [...missing].map(([id, name]) => ({ id, name }));
    throw new Error(`${missing.size} client(s) in the appointments are not in Zennly yet (Fresha ids: ${[...missing.keys()].slice(0, 10).join(', ')}${missing.size > 10 ? ', ...' : ''}). Run --phase customers-delta (or --phase delta) first. Nothing written.`);
  }
  const exist = new Map((await c.query('select id, client_request_id, status::text as status, is_locked, base_amount, discount_amount, date::text as date, start_time::text as start_time, therapist_name_snapshot as th, service_name_snapshot as sv, service_duration_snapshot as dur from bookings where client_request_id = any($1)', [plan.lines.map((l) => l.requestId)])).rows.map((x) => [x.client_request_id, x]));
  const therapistName = new Map((await c.query('select id, name from therapists where org_id=$1', [t.orgId])).rows.map((x) => [x.id, x.name]));

  // ---- prod-drift guard: print every non-internal trigger on the touched tables; refuse unknown ones unless acknowledged by name
  const inv = (await c.query(`select c.relname||'.'||t.tgname as k from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relname = any($1) order by 1`, [['bookings', 'payments', 'booking_tips', 'booking_therapists']])).rows.map((x) => x.k);
  r.triggerInventory = inv; r.unknownTriggers = inv.filter((k) => !KNOWN_TRIGGERS.has(k));
  const ack = new Set(t.ackTriggers || []);
  const unacked = r.unknownTriggers.filter((k) => !ack.has(k));
  if (unacked.length) throw new Error(`Unknown trigger(s) in the target DB (not in the local list): ${unacked.join(', ')}. Review them (they may block or alter imported rows), then re-run with --ack-triggers ${unacked.join(',')}`);
  const modeMap = t.modeMap || {};
  const modeOf = (m) => modeMap[m] ?? m;

  // a listed trigger that does not exist on this database (e.g. trg_booking_snapshots is absent on prod) is skipped and reported
  const present = new Set(inv);
  const has = (l) => l.filter(([tbl, trg]) => present.has(`${tbl}.${trg}`));
  r.absentTriggers = [...ALWAYS, ...HISTORY, ...CORRECT].filter(([tbl, trg]) => !present.has(`${tbl}.${trg}`)).map(([tbl, trg]) => `${tbl}.${trg}`);
  const ALWAYS_P = has(ALWAYS), HISTORY_P = has(HISTORY), CORRECT_P = has(CORRECT);
  r.disabled = [...ALWAYS_P, ...HISTORY_P, ...CORRECT_P];

  const t0 = Date.now();
  await toggle(c, ALWAYS_P, false);
  const idByRef = new Map();

  const insert = async (l) => {
    const sv = svc.get(normName(l.service)); const th = staffId.get(normName(l.staff));
    if (!sv) throw new Error(`Service not in org: ${l.service}`);
    if (!th) throw new Error(`Staff not in org: ${l.staff}`);
    const cid = l.customerFreshaId ? uuid5(`${t.orgId}|client:${l.customerFreshaId}`) : null;
    const cu = cid ? cust.get(cid) : null;
    if (cid && !cu) throw new Error(`Customer ${l.customerFreshaId} not in org (run phase B first)`);
    const end = addMin(l.time, l.duration);
    const final = l.price - l.discount;
    const q = await c.query(
      `insert into bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, payment_status,
         base_amount, discount_amount, final_amount, discount_status, discount_approved_by, discount_reason, service_name_snapshot, service_duration_snapshot, service_price_snapshot,
         therapist_name_snapshot, service_category_snapshot, customer_id, client_request_id, booking_group_id, created_by, is_walk_in, walk_in_label, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,($6::date+$7::time) at time zone 'Asia/Kathmandu',($6::date+$8::time) at time zone 'Asia/Kathmandu',$9::booking_status,'unpaid',
         $10,$11,$12,$13::discount_status_enum,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26, coalesce(($27::date+$28::time) at time zone 'Asia/Kathmandu', now())) returning id`,
      [t.branchId, sv.id, th, l.walkIn ? 'Walk-In' : cu ? cu.full_name : l.name, cu?.phone ?? null, l.date, l.time, end, l.status,
        l.price / 100, l.discount / 100, final / 100, l.discount > 0 ? 'approved' : 'none', l.discount > 0 ? t.adminId : null, l.discount > 0 ? 'Discount from Fresha import' : null,
        sv.name, l.duration, l.price / 100, therapistName.get(th), sv.category, cid, l.requestId, l.groupId, t.adminId, l.walkIn, l.walkIn ? 'Walk-In' : null, l.createdOn?.date ?? null, l.createdOn?.time ?? null]);
    return q.rows[0].id;
  };

  const todo = []; const byRef = new Map();
  for (const l of plan.lines) {
    const e = exist.get(l.requestId);
    if (e) {
      r.existing++; idByRef.set(l.refKey, e.id);
      const kinds = kindsOf(e, l);
      if (kinds.length) r.changed.push({ ref: l.ref, bookingId: e.id, client: l.name, date: l.date, kinds, was: { status: e.status, price: Number(e.base_amount), discount: Number(e.discount_amount), date: String(e.date).slice(0, 10), time: String(e.start_time).slice(0, 5), duration: Number(e.dur), staff: e.th, service: e.sv }, now: { status: l.status, price: l.price / 100, discount: l.discount / 100, date: l.date, time: l.time.slice(0, 5), duration: l.duration, staff: l.staff, service: l.service } });
      if (kinds.length) byRef.set(l.refKey, { e, l, kinds });
    } else todo.push(l);
  }
  // double entry (ZNLY-558): a visit Zennly already holds WITHOUT this Fresha key (made in Zennly, marketplace, or a ref Fresha no longer exports) is not
  // inserted a second time. Same customer (id, phone or name) + date + start time = blocked and listed; same customer + date at another time = listed only.
  r.doubleEntry = []; r.sameDayCheck = [];
  if (todo.length) {
    const keys = new Set(plan.lines.map((l) => l.requestId));
    const minDate = todo.map((l) => l.date).sort()[0];
    const zn = (await c.query(`select b.booking_number, b.date::text date, left(b.start_time::text,5) time, b.customer_id::text cid, b.customer_phone ph, lower(trim(b.customer_name)) nm,
        b.service_name_snapshot sv, b.client_request_id::text crid, b.booking_source src from bookings b join branches br on br.id=b.branch_id
      where br.org_id=$1 and b.status <> 'Cancelled' and b.date >= $2::date`, [t.orgId, minDate])).rows.filter((z) => !keys.has(z.crid));
    const dupOf = new Map();
    for (const l of todo) {
      const cid = l.customerFreshaId ? uuid5(`${t.orgId}|client:${l.customerFreshaId}`) : null;
      const { hit, others } = visitMatch(l, zn, { cid, phone: cust.get(cid)?.phone });
      const row = (z) => ({ ref: l.ref, client: l.name, date: l.date, time: l.time.slice(0, 5), service: l.service, booking: z.booking_number, zennlyTime: z.time, zennlyService: z.sv,
        source: !z.crid ? 'made in Zennly' : z.src === 'marketplace' ? 'marketplace' : 'Fresha ref not in this export' });
      if (hit) { r.doubleEntry.push({ ...row(hit), action: freshaWins ? 'Fresha row added; the Zennly row is on the removal list' : 'not added' }); if (!freshaWins) dupOf.set(l.refKey, hit.booking_number); }
      for (const z of others) r.sameDayCheck.push(row(z));
    }
    todo.splice(0, todo.length, ...todo.filter((l) => !dupOf.has(l.refKey)));
  }
  // future rows FIRST with the availability guards ON, one savepoint per row: a failing row is listed, not dropped silently
  for (const l of todo.filter((x) => x.future)) {
    await c.query('savepoint s');
    try { idByRef.set(l.refKey, await insert(l)); r.inserted++; await c.query('release savepoint s'); } catch (e) {
      await c.query('rollback to savepoint s'); r.failedFuture.push({ ref: l.ref, date: l.date, staff: l.staff, why: e.message.split('\n')[0].slice(0, 120) });
    }
  }
  await toggle(c, HISTORY_P, false);
  // --fresha-wins (ZNLY-558): a future row a guard refused (off shift, leave, blocked, clash...) is inserted anyway, guards off, like the app's
  // manager override: one audit_logs AVAILABILITY_OVERRIDE row with the refused code + reason (changed_by null = the importer, as for all its writes)
  r.overGuard = [];
  if (freshaWins) for (const f of r.failedFuture.splice(0)) {
    const l = todo.find((x) => x.ref === f.ref);
    await c.query('savepoint s');
    try {
      const id = await insert(l); idByRef.set(l.refKey, id); r.inserted++;
      await c.query(`insert into audit_logs (branch_id, table_name, record_id, action_type, new_data, changed_by, reason) values ($1,'bookings',$2,'AVAILABILITY_OVERRIDE',$3,null,$4)`,
        [t.branchId, id, { code: guardCode(f.why), message: f.why, override_reason: OVER_GUARD_REASON, therapist_name: l.staff, date: l.date, start: l.time.slice(0, 5), end: addMin(l.time, l.duration).slice(0, 5), source: 'fresha-import' }, OVER_GUARD_REASON]);
      await c.query('release savepoint s'); r.overGuard.push({ ...f, client: l.name, time: l.time.slice(0, 5), service: l.service });
    } catch (e) { await c.query('rollback to savepoint s'); r.failedFuture.push({ ...f, why: `${f.why} | still refused with guards off: ${e.message.split('\n')[0].slice(0, 120)}` }); }
  }
  for (const l of todo.filter((x) => !x.future)) { idByRef.set(l.refKey, await insert(l)); r.inserted++; }

  // ---- apply changes (opt-in): fields first, status LAST (after the payments), each booking in its own savepoint
  const toClose = []; const heldRefs = new Set(); const appliedRefs = new Set(); const touched = new Set();
  // owner's keep-list: Fresha refs (#ABC) or booking numbers (BK-...). Never touched by apply, listed in the report and the owner sheet; a number must exist in this org
  const keepIds = new Set();
  if (keepRaw.length) {
    const byNo = keepNos.length ? (await c.query(`select b.id, b.booking_number from bookings b join branches r on r.id=b.branch_id where r.org_id=$1 and b.booking_number = any($2)`, [t.orgId, keepNos])).rows : [];
    if (byNo.length !== keepNos.length) throw new Error(`--keep: booking number(s) not found in this org: ${keepNos.filter((n) => !byNo.some((x) => x.booking_number === n)).join(', ')}`);
    byNo.forEach((x) => keepIds.add(x.id));
    for (const k of keepRefs) { const l = plan.lines.find((x) => x.refKey === k); const id = l && idByRef.get(l.refKey); if (!id) throw new Error(`--keep: Fresha ref ${k} is not an existing booking in this org`); keepIds.add(id); }
    r.kept = (await c.query(`select b.booking_number, b.status::text status, b.date::text date, left(b.start_time::text,5) time, b.client_request_id is not null as imported from bookings b where b.id = any($1) order by 1`, [[...keepIds]])).rows;
  }
  if (apply && byRef.size) {
    const ids = [...byRef.values()].map((v) => v.e.id);
    const edited = new Set((await c.query(`select distinct record_id::text id from audit_logs where table_name='bookings' and record_id::text = any($1::text[]) and changed_by is not null and changed_at > $2::timestamptz`, [ids, opts.guardAfter || '-infinity'])).rows.map((x) => x.id));
    const foreign = new Set((await c.query(`select distinct booking_id::text id from payments where booking_id::text = any($1::text[]) and coalesce(notes,'') not like 'Fresha pay %'`, [ids])).rows.map((x) => x.id));
    const paid = new Set((await c.query(`select distinct booking_id::text id from payments where booking_id::text = any($1::text[])`, [ids])).rows.map((x) => x.id));
    const invPaid = new Set(plan.invoices.filter((i) => i.attached && i.status !== 'Voided' && i.paid > 0).flatMap((i) => i.lines.map((l) => l.refKey)));
    await toggle(c, CORRECT_P, false);
    for (const [refKey, { e, l, kinds }] of byRef) {
      const guardWhy = skipReason({ kept: keepIds.has(e.id), e, l, kinds, locked: e.is_locked, edited: edited.has(e.id), foreignPay: foreign.has(e.id), hasPay: paid.has(e.id), invPaid: invPaid.has(refKey) });
      // --fresha-wins: only the owner's keep-list holds a booking back; every other guard is overridden and listed
      const why = freshaWins ? (keepIds.has(e.id) ? guardWhy : null) : guardWhy;
      if (freshaWins && guardWhy && !why) r.overridden.push({ ref: l.ref, bookingId: e.id, client: l.name, date: l.date, kinds, guard: guardWhy });
      const item = { ref: l.ref, bookingId: e.id, client: l.name, date: l.date, kinds };
      if (why) { r.skipped.push({ ...item, reason: why }); heldRefs.add(refKey); continue; }
      const sv = svc.get(normName(l.service)); const th = staffId.get(normName(l.staff));
      if (!sv || !th) { r.skipped.push({ ...item, reason: `service or staff not in org (${!sv ? l.service : l.staff})` }); heldRefs.add(refKey); continue; }
      const f = fieldPatch(l, { sv, thId: th, thName: therapistName.get(th), adminId: t.adminId });
      await c.query('savepoint a');
      try {
        await c.query(`update bookings set service_id=$2, therapist_id=$3, date=$4, start_time=$5, end_time=$6, start_datetime=($4::date+$5::time) at time zone 'Asia/Kathmandu', end_datetime=($4::date+$6::time) at time zone 'Asia/Kathmandu',
          base_amount=$7, discount_amount=$8, final_amount=$9, discount_status=$10::discount_status_enum, discount_approved_by=$11, discount_reason=$12,
          service_name_snapshot=$13, service_duration_snapshot=$14, service_price_snapshot=$15, therapist_name_snapshot=$16, service_category_snapshot=$17 where id=$1`,
        [e.id, f.service_id, f.therapist_id, f.date, f.start_time, f.end_time, f.base_amount, f.discount_amount, f.final_amount, f.discount_status, f.discount_approved_by, f.discount_reason,
          f.service_name_snapshot, f.service_duration_snapshot, f.service_price_snapshot, f.therapist_name_snapshot, f.service_category_snapshot]);
        await c.query('release savepoint a');
        r.applied.push(item); appliedRefs.add(refKey); touched.add(e.id); if (kinds.includes('status')) toClose.push({ id: e.id, status: l.status });
      } catch (err) {
        await c.query('rollback to savepoint a'); r.skipped.push({ ...item, reason: `the database refused the change: ${err.message.split('\n')[0].slice(0, 120)}` }); heldRefs.add(refKey);
      }
    }
    if (!freshaWins) await toggle(c, CORRECT_P, true); // --fresha-wins keeps it off until after the removal step (money on closed/locked bookings too)
  }
  if (freshaWins) await toggle(c, CORRECT_P, false);

  // ---- payments, extras + tips, invoice by invoice (ZNLY-478). The Fresha rows a bill SHOULD have (splitInvoice, exact to the paisa) are compared with the
  // Fresha rows it HAS in this org. Equal: nothing. None yet: inserted. Different (an earlier run put them on the wrong booking): with --apply-changes the
  // import's own rows of that bill are replaced in one go, unless a booking involved is kept, locked, edited by a person or carries a Zennly payment (then the
  // bill is held and listed); without the flag the bill is only listed. Payment status of every touched booking is recomputed after (the trigger fires on insert only).
  const bookingGuard = async (ids) => {
    if (!ids.length) return new Map();
    const q = (await c.query(`select b.id::text id, b.is_locked,
        exists (select 1 from audit_logs a where a.table_name='bookings' and a.record_id::text=b.id::text and a.changed_by is not null and a.changed_at > $2::timestamptz) edited,
        exists (select 1 from payments p where p.booking_id=b.id and coalesce(p.notes,'') not like 'Fresha pay %') foreign_pay
      from bookings b where b.id::text = any($1::text[])`, [ids, opts.guardAfter || '-infinity'])).rows;
    return new Map(q.map((x) => [x.id, keepIds.has(x.id) ? 'kept by owner' : freshaWins ? null : x.is_locked ? 'day closed in Zennly' : x.edited ? 'edited in Zennly (audit log)' : x.foreign_pay ? 'has a payment recorded in Zennly' : null]));
  };
  const freshaRowsOf = async (no) => (await c.query(`select p.id, p.booking_id::text booking_id, p.amount, p.notes, p.payment_mode from payments p join bookings b on b.id=p.booking_id join branches br on br.id=b.branch_id
      where br.org_id=$1 and p.notes like 'Fresha pay % inv ' || $2 || ' appt %'`, [t.orgId, no])).rows;
  const haveOf = async (no) => Number((await c.query(`select coalesce(sum(x.a),0)::numeric s from (
        select p.amount a from payments p join bookings b on b.id=p.booking_id join branches br on br.id=b.branch_id where br.org_id=$1 and p.notes like 'Fresha pay % inv ' || $2 || ' appt %'
        union all select k.amount from booking_tips k join bookings b on b.id=k.booking_id join branches br on br.id=b.branch_id where br.org_id=$1 and k.notes = 'Fresha tip inv ' || $2
        union all select sp.amount from product_sale_payments sp where sp.sale_id = $3) x`, [t.orgId, no, uuid5(`${t.orgId}|fresha-extra:${no}`)])).rows[0].s);
  const bookingNo = new Map();
  const noOf = async (ids) => { const need = ids.filter((i) => !bookingNo.has(i)); if (need.length) for (const x of (await c.query('select id::text id, booking_number n from bookings where id::text = any($1::text[])', [need])).rows) bookingNo.set(x.id, x.n); return ids.map((i) => bookingNo.get(i)); };
  let extraProductId = null;
  const extraProduct = async () => {
    if (extraProductId) return extraProductId;
    const id = uuid5(`${t.orgId}|fresha-extra-product`);
    await c.query(`insert into products (id, org_id, name, description, price_npr, is_active, track_stock, sell_at_checkout, earns_commission, notify_low)
      values ($1,$2,$3,'Amounts Fresha bills charged besides their appointments; the export does not name the item (ZNLY-478)',0,false,false,false,false,false) on conflict (id) do nothing`, [id, t.orgId, EXTRA_PRODUCT]);
    extraProductId = id; return id;
  };
  r.extraPaisa = 0;
  for (const inv of plan.invoices) {
    if (!inv.attached) { r.notImported.push({ inv: inv.no, status: inv.status, gross: inv.gross / 100, paid: inv.paid / 100 }); continue; }
    if (inv.status === 'Voided') continue;
    const hold = async (why) => { const have = await haveOf(inv.no); r.heldInvoices.push({ inv: inv.no, paid: Math.round(inv.paid - have * 100) / 100, alreadyIn: have, why }); };
    if (apply && inv.lines.some((l) => heldRefs.has(l.refKey))) { await hold('a booking of this bill was left alone'); continue; } // money of a booking we did not touch stays out
    const ids = inv.lines.map((l) => idByRef.get(l.refKey));
    if (ids.some((id) => !id)) { await hold('a booking of this bill is not in Zennly (double entry or refused insert)'); continue; }
    // ZNLY-558: money not in Zennly yet goes onto a booking only when nobody guards it (kept, day closed, edited in Zennly, Zennly payment)
    const g0 = await bookingGuard(ids); const guarded = guardedOf(ids, g0);
    const holdGuarded = async () => { const n = await noOf(guarded); await hold(`a booking of this bill is guarded: ${guarded.map((id, i) => `${n[i]} ${g0.get(id)}`).join('; ')}`); };
    const { parts, tip, orphan } = splitInvoice(inv);
    for (const o of orphan) r.orphanPayments.push({ inv: inv.no, payment: o.pay.no, paisa: o.amount, why: 'payment above the bill total' });
    const want = parts.filter((x) => x.slot !== 'extra').map((x) => ({ booking_id: ids[x.slot], note: `Fresha pay ${x.pay.no} inv ${inv.no} appt ${inv.lines[x.slot].refKey}`, paisa: x.amount, pay: x.pay }));
    const has = await freshaRowsOf(inv.no);
    const key = (bid, note, paisa) => `${bid}|${note}|${paisa}`;
    const same = has.length === want.length && JSON.stringify(has.map((h) => key(h.booking_id, h.notes, Math.round(Number(h.amount) * 100))).sort()) === JSON.stringify(want.map((w) => key(w.booking_id, w.note, w.paisa)).sort());
    const insertWant = async (modeByPay = new Map()) => {
      for (const w of want) {
        await c.query(`insert into payments (booking_id, amount, payment_mode, recorded_by, notes, created_at) values ($1,$2,$3,$4,$5, ($6::date+$7::time) at time zone 'Asia/Kathmandu')`,
          [w.booking_id, w.paisa / 100, modeByPay.get(w.pay.no) ?? modeOf(w.pay.mode), t.adminId, w.note, w.pay.stamp.date, w.pay.stamp.time]);
        r.payments.inserted++; r.payments.paisa += w.paisa; touched.add(w.booking_id);
      }
    };
    if (same) r.payments.existing += has.length;
    else if (!has.length) { if (guarded.length) { await holdGuarded(); continue; } await insertWant(); }
    else {
      const involved = [...new Set([...has.map((h) => h.booking_id), ...want.map((w) => w.booking_id)])];
      const fromTo = { from: has.map((h) => ({ booking: h.booking_id, amount: Number(h.amount) })), to: want.map((w) => ({ booking: w.booking_id, amount: w.paisa / 100 })) };
      const nos = new Map(involved.map((id, i) => [id, i])); const numbers = await noOf(involved);
      const show = (xs) => xs.map((x) => `${numbers[nos.get(x.booking)]} ${x.amount.toFixed(2)}`).join(', ');
      const item = { inv: inv.no, from: show(fromTo.from), to: show(fromTo.to) };
      if (!apply) { r.payDiffers.push(item); await hold('Fresha payments sit on other bookings (run with --apply-changes)'); continue; }
      const g = await bookingGuard(involved); const blocked = involved.filter((id) => g.get(id));
      if (blocked.length) { r.payDiffers.push({ ...item, held: blocked.map((id) => `${numbers[nos.get(id)]}: ${g.get(id)}`).join('; ') }); await hold('a booking involved is guarded'); continue; }
      // keep the payment method each Fresha payment already has in Zennly (an earlier run may have used --mode-map)
      const modeByPay = new Map(has.map((h) => [/^Fresha pay (\S+) /.exec(h.notes)[1], h.payment_mode]));
      await c.query('delete from payments where id = any($1::uuid[])', [has.map((h) => h.id)]);
      has.forEach((h) => touched.add(h.booking_id));
      await insertWant(modeByPay);
      r.moved.push(item);
    }
    // the bill's extra: ONE sale of the hidden "not specified" item at the exact amount, linked to the bill's anchor booking; its payments carry the payment time
    if (inv.extra > 0) {
      const sid = uuid5(`${t.orgId}|fresha-extra:${inv.no}`);
      const xp = parts.filter((x) => x.slot === 'extra');
      const paidX = xp.reduce((a2, x) => a2 + x.amount, 0);
      const ex = (await c.query('select total_amount, (select coalesce(sum(amount),0) from product_sale_payments where sale_id=$1)::numeric paid from product_sales where id=$1', [sid])).rows[0];
      if (ex) {
        if (Math.round(Number(ex.total_amount) * 100) !== inv.extra || Math.round(Number(ex.paid) * 100) !== paidX) r.extraMismatch.push({ inv: inv.no, stored: [Number(ex.total_amount), Number(ex.paid)], fresha: [inv.extra / 100, paidX / 100] });
      } else {
        if (guarded.length) { await holdGuarded(); continue; }
        const anchorId = idByRef.get(inv.anchorRef ?? inv.lines[0].refKey);
        const l0 = inv.lines.find((l) => l.refKey === (inv.anchorRef ?? inv.lines[0].refKey));
        const cid = l0.customerFreshaId ? uuid5(`${t.orgId}|client:${l0.customerFreshaId}`) : null;
        const modes = [...new Set(xp.map((x) => modeOf(x.pay.mode)))];
        const at = xp[0]?.pay.stamp || inv.payments[0]?.stamp || { date: inv.day, time: '12:00:00' };
        await c.query(`insert into product_sales (id, org_id, branch_id, product_id, product_name, quantity, unit_price_npr, total_amount, payment_mode, customer_id, sold_by, notes, booking_id, created_at)
          values ($1,$2,$3,$4,$5,1,$6,$6,$7,$8,$9,$10,$11, ($12::date+$13::time) at time zone 'Asia/Kathmandu')`,
        [sid, t.orgId, t.branchId, await extraProduct(), `Fresha bill #${inv.no}: item not specified`, inv.extra / 100, modes.length > 1 ? 'Split' : modes[0] || modeOf(inv.payments[0]?.mode || 'Cash'), cid, t.adminId,
          `Fresha extra inv ${inv.no}: the bill charged this above its appointments; the export does not name the item`, anchorId, at.date, at.time]);
        for (const x of xp) await c.query(`insert into product_sale_payments (sale_id, org_id, payment_mode, amount, created_at) values ($1,$2,$3,$4, ($5::date+$6::time) at time zone 'Asia/Kathmandu')`,
          [sid, t.orgId, modeOf(x.pay.mode), x.amount / 100, x.pay.stamp.date, x.pay.stamp.time]);
        r.extras.push({ inv: inv.no, amount: inv.extra / 100, paid: paidX / 100, booking: (await noOf([anchorId]))[0] }); r.extraPaisa += paidX;
      }
    }
    if (tip > 0) {
      const note = `Fresha tip inv ${inv.no}`;
      const ex = await c.query(`select 1 from booking_tips k join bookings b on b.id=k.booking_id join branches br on br.id=b.branch_id where br.org_id=$1 and k.notes=$2`, [t.orgId, note]);
      if (!ex.rowCount) {
        if (guarded.length) { await holdGuarded(); continue; }
        const at = inv.payments.find((p) => p.type === 'Sale').stamp;
        await c.query(`insert into booking_tips (booking_id, amount, recorded_by, notes, created_at) values ($1,$2,$3,$4, ($5::date+$6::time) at time zone 'Asia/Kathmandu')`,
          [ids[0], tip / 100, t.adminId, note, at.date, at.time]);
        r.tips.inserted++; r.tips.paisa += tip;
      }
    }
  }
  // the payment trigger runs on INSERT only: after a correction or a move, set payment_status the way update_booking_payment_status does
  if (touched.size) {
    const q = await c.query(`update bookings b set payment_status = x.ps from (
        select b2.id, case when coalesce(sum(p.amount),0) >= b2.final_amount then 'paid' when coalesce(sum(p.amount),0) > 0 then 'partial' else 'unpaid' end ps
        from bookings b2 left join payments p on p.booking_id=b2.id where b2.id::text = any($1::text[]) group by b2.id, b2.final_amount) x
      where b.id=x.id and b.payment_status <> x.ps returning b.id`, [[...touched]]);
    r.paymentStatusFixed = q.rowCount;
  }

  // ---- G1: appointments that exist in Zennly but are GONE from Fresha (deleted there). The owner's list (--gone-refs) is validated, then each booking is
  // CANCELLED (never deleted) with a reason, only if it is still Confirmed with no money and no Zennly-side edit, and only inside the date range the new files cover.
  if (apply && goneRefs.length) {
    const dates = plan.lines.map((l) => l.date).sort(); const lo = dates[0], hi = dates.at(-1);
    const inNew = new Set(plan.lines.map((l) => l.refKey));
    const gone = goneRefs.map((ref) => ({ ref, refKey: normRef(ref), requestId: uuid5(`${t.orgId}|appt:${normRef(ref)}`) }));
    for (const g of gone) if (inNew.has(g.refKey)) throw new Error(`--gone-refs: ${g.ref} IS in the new export, so it is not gone`);
    const rows = (await c.query(`select b.id, b.client_request_id, b.status::text status, b.date::text date, left(b.start_time::text,5) time, b.booking_number from bookings b join branches r on r.id=b.branch_id where r.org_id=$1 and b.client_request_id = any($2)`, [t.orgId, gone.map((g) => g.requestId)])).rows;
    const bad = gone.filter((g) => !rows.some((x) => x.client_request_id === g.requestId)); if (bad.length) throw new Error(`--gone-refs: not an existing booking in this org: ${bad.map((g) => g.ref).join(', ')}`);
    const ids = rows.map((x) => x.id);
    const edited = new Set((await c.query(`select distinct record_id::text id from audit_logs where table_name='bookings' and record_id::text = any($1::text[]) and changed_by is not null and changed_at > $2::timestamptz`, [ids, opts.guardAfter || '-infinity'])).rows.map((x) => x.id));
    const money = new Set((await c.query(`select distinct booking_id::text id from payments where booking_id::text = any($1::text[]) union select distinct booking_id::text from booking_tips where booking_id::text = any($1::text[])`, [ids])).rows.map((x) => x.id));
    for (const g of gone) {
      const x = rows.find((y) => y.client_request_id === g.requestId); const item = { ref: g.ref, bookingId: x.id, booking: x.booking_number, date: x.date, was: x.status };
      const why = keepIds.has(x.id) ? 'kept by owner' : x.status === 'Cancelled' ? 'already Cancelled' : x.status !== 'Confirmed' ? `status in Zennly is ${x.status}` : edited.has(x.id) ? 'edited in Zennly after the import (audit log)' : money.has(x.id) ? 'money is attached (payment or tip)'
        : (x.date < lo || x.date > hi) ? `date ${x.date} is outside the range the new files cover (${lo} to ${hi})` : null;
      if (why) { r.gone.push({ ...item, action: x.status === 'Cancelled' ? 'already done' : 'skipped', reason: why }); continue; }
      await c.query(`update bookings set status='Cancelled', cancellation_reason=$2 where id=$1`, [x.id, GONE_NOTE]);
      r.gone.push({ ...item, action: 'cancelled', reason: GONE_NOTE });
    }
  }
  // status last; a refusal here is unexpected (fields already changed), so it aborts the whole run instead of leaving a half-applied booking
  // --fresha-wins: a closed or day-locked booking takes Fresha's status too, and a paid booking Fresha cancelled gets no refund row (Fresha shows none); both triggers off for this step
  const REFUND_P = freshaWins ? has([['bookings', 'trg_handle_booking_cancellation_refund', 'Fresha shows no refund']]) : [];
  if (freshaWins) {
    await toggle(c, [...CORRECT_P, ...REFUND_P], false);
    r.cancelledWithMoney = (await c.query(`select b.booking_number, b.payment_status::text ps from bookings b where b.id = any($1::uuid[]) and b.payment_status in ('paid','partial')`, [toClose.filter((x) => x.status === 'Cancelled').map((x) => x.id)])).rows;
  }
  for (const x of toClose) {
    try { await c.query('update bookings set status=$2::booking_status where id=$1', [x.id, x.status]); } catch (err) { throw new Error(`Status ${x.status} refused for booking ${x.id}: ${err.message.split('\n')[0]}. Nothing written.`); }
  }
  if (freshaWins) {
    r.removal = await removeZennlyOnly(c, t, { keys: new Set((opts.appts || []).map((a) => uuid5(`${t.orgId}|appt:${normRef(a['Ref #'])}`))), mode: opts.remove || 'list', extraProductId: uuid5(`${t.orgId}|fresha-extra-product`), keepIds, customers: opts.zennlyOnlyCustomers || [] });
    // payment status of Fresha bookings that lost a Zennly payment
    const lost = [...new Set(r.removal.mode === 'delete' ? [...r.removal.payments, ...r.removal.tips].map((x) => x.booking_number) : [])];
    if (lost.length) await c.query(`update bookings b set payment_status = x.ps from (select b2.id, case when coalesce(sum(p.amount),0) >= b2.final_amount then 'paid' when coalesce(sum(p.amount),0) > 0 then 'partial' else 'unpaid' end ps
        from bookings b2 join branches br on br.id=b2.branch_id left join payments p on p.booking_id=b2.id where br.org_id=$2 and b2.booking_number = any($1) group by b2.id, b2.final_amount) x where b.id=x.id and b.payment_status <> x.ps`, [lost, t.orgId]);
    await toggle(c, [...CORRECT_P, ...REFUND_P], true);
  }
  await toggle(c, [...ALWAYS_P, ...HISTORY_P], true);
  r.lockMs = Date.now() - t0;
  const bad = (await c.query(`select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname = any($1) and t.tgenabled <> 'O' and c.relname = any($2)`, [[...ALWAYS_P, ...HISTORY_P, ...CORRECT_P, ...REFUND_P].map((x) => x[1]), ['bookings', 'payments', 'booking_tips', 'booking_therapists']])).rows;
  if (bad.length) throw new Error(`Trigger(s) not re-enabled: ${JSON.stringify(bad)}`);

  // post-insert asserts: exact price/discount and true duration for EVERY imported row
  const refs = plan.lines.map((l) => l.requestId); const byRefKey = new Map(plan.lines.map((l) => [l.ref, l.refKey]));
  const chk = (await c.query(
    `select b.client_request_id, b.base_amount, b.discount_amount, b.final_amount, b.service_duration_snapshot, extract(epoch from (b.end_datetime-b.start_datetime))/60 as mins from bookings b where b.client_request_id = any($1)`, [refs])).rows;
  const byReq = new Map(plan.lines.map((l) => [l.requestId, l]));
  const changedRefs = new Set(r.changed.filter((x) => !appliedRefs.has(byRefKey.get(x.ref))).map((x) => x.ref));
  const wrong = chk.filter((b) => { const l = byReq.get(b.client_request_id); if (changedRefs.has(l.ref)) return false; return Math.round(Number(b.base_amount) * 100) !== l.price || Math.round(Number(b.discount_amount) * 100) !== l.discount || Number(b.mins) !== l.duration || Number(b.service_duration_snapshot) !== l.duration; });
  if (wrong.length) throw new Error(`${wrong.length} booking(s) differ from Fresha after insert (price/discount/duration), e.g. ${JSON.stringify(wrong[0])}`);
  r.verified = chk.length;
  // no booking may hold more Fresha money than its final price (nothing paid twice)
  const over = (await c.query(`select b.booking_number, b.final_amount, sum(p.amount) paid from bookings b join payments p on p.booking_id=b.id and p.notes like 'Fresha pay %'
      where b.client_request_id = any($1) group by 1,2 having sum(p.amount) > b.final_amount`, [refs])).rows;
  if (over.length) throw new Error(`${over.length} booking(s) would hold more Fresha money than their price, e.g. ${JSON.stringify(over.slice(0, 3))}. Nothing written.`);

  // ---- reconciliation against the DB itself (all must balance or the run aborts)
  const failed = new Set([...r.failedFuture, ...r.doubleEntry.filter((d) => d.action === 'not added')].map((f) => f.ref));
  // a changed existing booking is REPORTED, not applied: it counts with its stored (old) values
  const chBy = new Map(r.changed.filter((x) => !appliedRefs.has(byRefKey.get(x.ref))).map((x) => [x.ref, x.was]));
  const exp = plan.lines.filter((l) => !failed.has(l.ref)).map((l) => { const w = chBy.get(l.ref); return w ? { ...l, status: w.status, date: w.date, price: Math.round(w.price * 100), discount: Math.round(w.discount * 100), staff: w.staff } : l; });
  const q1 = async (sql, p) => (await c.query(sql, p)).rows;
  const db = {
    staff: Object.fromEntries((await q1(`select therapist_name_snapshot n, count(*)::int k from bookings where client_request_id = any($1) group by 1`, [refs])).map((x) => [x.n, x.k])),
    day: Object.fromEntries((await q1(`select date::text d, count(*)::int k from bookings where client_request_id = any($1) group by 1`, [refs])).map((x) => [x.d, x.k])),
    status: Object.fromEntries((await q1(`select status::text s, count(*)::int k from bookings where client_request_id = any($1) group by 1`, [refs])).map((x) => [x.s, x.k])),
    pay: Number((await q1(`select coalesce(sum(p.amount),0)::numeric s from payments p join bookings b on b.id=p.booking_id where b.client_request_id = any($1) and p.notes like 'Fresha pay %'`, [refs]))[0].s),
    tips: Number((await q1(`select coalesce(sum(t.amount),0)::numeric s from booking_tips t join bookings b on b.id=t.booking_id where b.client_request_id = any($1) and t.notes like 'Fresha tip %'`, [refs]))[0].s),
    extra: Number((await q1(`select coalesce(sum(sp.amount),0)::numeric s from product_sale_payments sp join product_sales ps on ps.id=sp.sale_id where ps.org_id=$1 and ps.product_id=$2`, [t.orgId, uuid5(`${t.orgId}|fresha-extra-product`)]))[0].s),
    base: Number((await q1(`select coalesce(sum(base_amount),0)::numeric s from bookings where client_request_id = any($1)`, [refs]))[0].s),
    disc: Number((await q1(`select coalesce(sum(discount_amount),0)::numeric s from bookings where client_request_id = any($1)`, [refs]))[0].s),
  };
  const tally = (k) => exp.reduce((m, l) => { m[k(l)] = (m[k(l)] || 0) + 1; return m; }, {});
  const same = (A, B) => JSON.stringify(Object.entries(A).sort()) === JSON.stringify(Object.entries(B).sort());
  const csvPay = plan.invoices.reduce((a, i) => a + i.paid, 0);
  const rec = {
    staffOk: same(tally((l) => l.staff), db.staff), dayOk: same(tally((l) => l.date), db.day),
    statusOk: same(tally((l) => l.status), db.status),
    baseOk: Math.round(db.base * 100) === exp.reduce((a, l) => a + l.price, 0), discOk: Math.round(db.disc * 100) === exp.reduce((a, l) => a + l.discount, 0),
    csvPayments: csvPay / 100, dbPayments: db.pay, dbTips: db.tips, dbExtras: db.extra,
    notImportedPaid: r.notImported.reduce((a, n) => a + n.paid, 0), heldPaid: r.heldInvoices.reduce((a, n) => a + n.paid, 0), orphanAboveAppointments: r.orphanPayments.reduce((a, o) => a + o.paisa, 0) / 100,
  };
  rec.moneyIdentity = Math.round((db.pay + db.tips + db.extra + rec.notImportedPaid + rec.heldPaid + rec.orphanAboveAppointments) * 100) === csvPay;
  r.reconciliation = rec;
  if (freshaWins) r.perDay = await perDayCheck(c, t, opts.appts || []);
  if (!(rec.staffOk && rec.dayOk && rec.statusOk && rec.baseOk && rec.discOk && (rec.moneyIdentity || r.failedFuture.length))) throw new Error(`Reconciliation failed: ${JSON.stringify(rec)}${r.failedFuture.length ? ` | ${r.failedFuture.length} future booking(s) could not be inserted, e.g. ${JSON.stringify(r.failedFuture.slice(0, 3))}` : ''}`);
  return r;
}
