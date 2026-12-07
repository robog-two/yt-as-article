(() => {
  if (document.getElementById('yta-fonts')) return;
  const api = globalThis.browser || globalThis.chrome;
  if (!api?.runtime?.getURL) return;

  const face = (file, style) => `@font-face{font-family:'Literata YTA';font-style:${style};font-weight:400 700;font-display:swap;src:url('${api.runtime.getURL('fonts/' + file)}') format('woff2');}`;

  // Injected here rather than in styles.css because a content-script stylesheet has no portable extension-URL syntax across Chrome MV3 and Firefox MV2.
  const style = document.createElement('style');
  style.id = 'yta-fonts';
  style.textContent = face('Literata-latin-var.woff2', 'normal') + face('Literata-Italic-latin-var.woff2', 'italic');
  (document.head || document.documentElement).appendChild(style);
})();
