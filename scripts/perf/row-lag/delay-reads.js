// ZNLY-531 check: every Supabase READ (GET/HEAD, or a get_* rpc) waits 3 s; writes go at once. Mirrors a slow network on reads.
(() => {
  const f = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || (input && input.method) || 'GET').toUpperCase();
    const isRead = /:56421\/rest\/v1\//.test(url) && (method === 'GET' || method === 'HEAD' || /\/rpc\/get_/.test(url));
    return isRead && window.__delayReads ? new Promise((r) => setTimeout(r, 3000)).then(() => f(input, init)) : f(input, init);
  };
})();
