// Chargé avant l'affichage, pour éviter un éclair de la mauvaise couleur.
(() => {
  const system = matchMedia('(prefers-color-scheme: light)');
  const read = () => { try { return localStorage.getItem('theme'); } catch { return null; } };
  const apply = () => {
    const choice = read(), t = choice === 'light' || choice === 'dark' ? choice : system.matches ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name=theme-color]').content = t === 'light' ? '#f5f2ea' : '#0b0b0c';
  };
  window.theme = { get: () => read() || 'auto', set: (v) => { try { localStorage.setItem('theme', v); } catch { /* navigation privée */ } apply(); } };
  system.addEventListener('change', apply);
  addEventListener('storage', apply);
  apply();
})();
