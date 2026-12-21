// Runs before the page paints, so the right theme shows from the first frame.
(function () {
  var saved = null; try { saved = localStorage.getItem('nx_theme'); } catch (e) { /* storage blocked */ }
  var sys = matchMedia('(prefers-color-scheme: light)');
  window.setTheme = function (t, keep) {
    document.documentElement.dataset.theme = t; var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'light' ? '#eef5f9' : '#021830';
    if (keep) { saved = t; try { localStorage.setItem('nx_theme', t); } catch (e) { /* storage blocked */ } }
    dispatchEvent(new Event('themechange'));
  };
  window.setTheme(saved === 'light' || saved === 'dark' ? saved : sys.matches ? 'light' : 'dark');
  sys.addEventListener('change', function (e) { if (!saved) window.setTheme(e.matches ? 'light' : 'dark'); });
})();
