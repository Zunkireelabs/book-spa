// Fetches the files of an on-demand part before it is asked for (ZNLY-566). <link rel="modulepreload">, never import():
// a failed import() would reload the page (lib/version.js), maybe while someone is filling a form. A failed link does nothing.
// Resolves true only when every file arrived, so an import() after it cannot fail. The list is written by vite.config.mjs.
const asked = new Map();

const fetchFile = (href) => {
  if (!asked.has(href)) {
    asked.set(href, new Promise((resolve) => {
      if (document.querySelector(`script[src="${href}"], link[rel="modulepreload"][href="${href}"]`)) { resolve(true); return; }
      const link = document.createElement('link');
      link.rel = 'modulepreload';
      link.crossOrigin = '';
      link.href = href;
      link.onload = () => resolve(true);
      link.onerror = () => { link.remove(); asked.delete(href); resolve(false); };
      document.head.appendChild(link);
    }));
  }
  return asked.get(href);
};

export function prefetchFiles(key) {
  let files;
  try { files = JSON.parse(document.getElementById('prefetch-list')?.textContent || '{}')[key]; } catch { /* dev and tests: no list */ }
  if (!files) return Promise.resolve(false);
  return Promise.all(files.map((f) => fetchFile(`/assets/${f}`))).then((ok) => ok.every(Boolean));
}
