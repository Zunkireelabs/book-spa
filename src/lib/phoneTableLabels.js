// Phone tables (tailwind.css, "Phone: no list table scrolls sideways"): the columns that drop under the name are shown as "Label: value", so each
// cell needs its column's header text as data-label. React does not manage that attribute, so a re-render leaves it alone.
// shortcut: one body-wide childList observer (debounced to a frame) re-labels every table; upgrade to a per-table hook if tables ever number in the hundreds.
export const labelTableCells = (root = document) => {
  root.querySelectorAll('.bui-table-scroller table').forEach((table) => {
    const heads = Array.from(table.querySelectorAll('thead tr:first-child > th')).map((th) => th.textContent.trim());
    if (heads.length < 5) return;
    table.querySelectorAll('tbody tr').forEach((tr) => {
      Array.from(tr.children).forEach((cell, i) => {
        if (i < 3 || i >= heads.length - 1) return;
        if (!heads[i]) { cell.toggleAttribute('data-empty', true); return; } // a column with no heading (a row chevron) has nothing to say on its own line
        if (cell.getAttribute('data-label') !== heads[i]) cell.setAttribute('data-label', heads[i]);
        const empty = cell.textContent.trim() === '' && !cell.querySelector('svg,img,input,button'); // a cell with nothing to show gets no "Label:" line
        if (empty !== cell.hasAttribute('data-empty')) cell.toggleAttribute('data-empty', empty);
      });
    });
  });
};

export const startPhoneTableLabels = () => {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
  let frame = 0;
  const run = () => { frame = 0; labelTableCells(); };
  const mo = new MutationObserver(() => { if (!frame) frame = window.requestAnimationFrame(run); });
  mo.observe(document.body, { childList: true, subtree: true });
  run();
  return () => { mo.disconnect(); if (frame) window.cancelAnimationFrame(frame); };
};
