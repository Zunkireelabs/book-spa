// Pure helpers behind the split-payment form (SplitTenderEditor) and the services that send it.
// A form row is `{ amount: string, paymentMode: string }`. With ONE row the amount is implicit (it follows
// the total being collected), so the common single-method path costs no extra typing.
// `+ 0` turns a -0 (e.g. 0.3 - 0.1 - 0.2 float drift rounded) into a plain 0.
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100 + 0;

// First immediately-selectable leaf of the payment-method tree (a group is not selectable once it has sub-methods).
export function firstLeafValue(tree) {
  for (const item of tree || []) {
    if (!item.subMethods || item.subMethods.length === 0) return item.value;
    return item.subMethods[0].value;
  }
  return undefined;
}

// The tenders the form currently represents, as `{ amount, paymentMode }[]` with amount > 0.
export function resolveTenders(rows, total) {
  const list = rows || [];
  if (list.length === 1) {
    const amount = round2(total);
    return amount > 0 && list[0].paymentMode ? [{ amount, paymentMode: list[0].paymentMode }] : [];
  }
  return list
    .map((r) => ({ amount: round2(r.amount), paymentMode: r.paymentMode }))
    .filter((t) => t.amount > 0 && t.paymentMode);
}

// What is still to collect: > 0 short, < 0 over, 0 exactly covered.
export const tenderRemaining = (rows, total) =>
  round2(round2(total) - resolveTenders(rows, total).reduce((s, t) => s + t.amount, 0));

// Footer reason for a form: '' when the tenders cover `total` exactly.
export function tenderReason(rows, total) {
  if (!(round2(total) > 0)) return '';
  const left = tenderRemaining(rows, total);
  if (left > 0) return `Collect ${left.toLocaleString('en-IN')} more`;
  if (left < 0) return `${(-left).toLocaleString('en-IN')} over the total`;
  return '';
}

// Service-layer shape. 0-1 tender keeps the legacy single-mode parameters only (so the old RPC path is
// exercised byte-for-byte); 2+ also sends `p_tenders`. `mode` is always the first tender's mode.
export function toRpcTenders(tenders) {
  const list = (tenders || []).filter((t) => t && round2(t.amount) > 0);
  return {
    mode: list[0]?.paymentMode ?? null,
    rpc: list.length > 1 ? list.map((t) => ({ amount: round2(t.amount), payment_mode: t.paymentMode })) : null,
  };
}

// Throws if a caller passes tenders that do not add up to the amount (client-side guard; the RPC re-checks).
export function assertTendersCover(tenders, total) {
  if (!tenders || tenders.length === 0) return;
  const sum = round2(tenders.reduce((s, t) => s + round2(t.amount), 0));
  if (sum !== round2(total)) throw new Error(`Payment methods add up to ${sum}, not ${round2(total)}.`);
}
