// Tank-shaped loading placeholders (styles in tankskel.css). A plain script, so it shows before three.js has even downloaded.
(function () {
  const FISH = '<svg class="ts-fish" viewBox="0 0 60 36"><path d="M22 18 L4 5 Q9 18 4 31 Z"/><ellipse cx="37" cy="18" rx="18" ry="13"/><circle cx="47" cy="14" r="2.2" fill="#fff"/></svg>';
  const make = (cls) => {
    const d = document.createElement('div'); d.className = 'tank-skel ' + cls; d.setAttribute('aria-hidden', 'true');
    d.innerHTML = `<div class="ts-glass"><div class="ts-water">${FISH}</div><div class="ts-sand"></div></div><div class="ts-stand"></div><div class="ts-msg">Filling the tank…</div>`;
    return d;
  };
  window.TankSkel = {
    make,
    // lay a placeholder over each matching canvas until its fish arrive
    cover(selector, cls) { document.querySelectorAll(selector).forEach((c) => { const w = document.createElement('div'); w.className = 'ts-wrap'; c.before(w); w.append(c, make(cls)); }); },
    // water level follows the real download progress
    progress(frac) {
      const p = Math.round(frac * 100);
      document.querySelectorAll('.tank-skel').forEach((s) => { s.style.setProperty('--lvl', `${30 + frac * 55}%`); s.querySelector('.ts-msg').textContent = `Filling the tank… ${p}%`; });
    },
    done() { document.querySelectorAll('.tank-skel').forEach((s) => { s.classList.add('gone'); setTimeout(() => s.remove(), 600); }); },
  };
})();
