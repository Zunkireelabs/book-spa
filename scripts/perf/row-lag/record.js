// Samples every 50 ms: header status pill, the row's chip text, and whether a row action button is clickable.
(() => {
  const rowSel = '[data-block-row="__ID__"]';
  const log = window.__lag = [];
  const t0 = performance.now();
  let last = '';
  const tick = () => {
    const sec = document.querySelector('section[aria-label="This booking"]');
    const panel = sec?.closest('[role="dialog"], aside, .fixed') || document;
    const pills = [...panel.querySelectorAll('span.rounded-full.first-letter\\:uppercase')].map((e) => e.textContent.trim().toLowerCase());
    const row = document.querySelector(rowSel);
    const btns = row ? [...row.querySelectorAll('button')].filter((b) => /^(Start|Done|Confirm)$/.test(b.textContent.trim())).map((b) => `${b.textContent.trim()}${b.disabled ? '(off)' : '(ON)'}`) : [];
    const chip = row ? (row.querySelector('button')?.innerText.split('\n').pop() || '') : '';
    const s = JSON.stringify({ header: pills[0] || '', chip: chip.toLowerCase(), btns });
    if (s !== last) { log.push({ t: Math.round(performance.now() - t0), ...JSON.parse(s) }); last = s; }
  };
  window.__lagTimer = setInterval(tick, 50);
  return 'recording';
})()
