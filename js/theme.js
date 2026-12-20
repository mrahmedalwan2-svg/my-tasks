// theme.js: picks the light or the dark look before the page is drawn, so it never flashes
// the wrong one. The choice is kept on this device: light (the default), dark, or auto,
// which follows the phone's or the computer's own setting and changes with it.
// This is a plain script, loaded in the page head; app.js changes the choice through window.myTheme.
(function () {
  var KEY = 'mytasks.theme';
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function choice() {
    try { var v = localStorage.getItem(KEY); return v === 'dark' || v === 'auto' ? v : 'light'; } catch (e) { return 'light'; }
  }
  function apply() {
    var c = choice();
    var dark = c === 'dark' || (c === 'auto' && !!media && media.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.setAttribute('content', dark ? '#2A2F30' : '#FFFFFF');
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', dark ? 'dark' : 'light');
    return dark;
  }
  apply();
  if (media && media.addEventListener) media.addEventListener('change', apply);
  window.myTheme = {
    get: choice,
    isDark: function () { return document.documentElement.getAttribute('data-theme') === 'dark'; },
    set: function (v) { try { localStorage.setItem(KEY, v); } catch (e) { /* private mode: this visit only */ } return apply(); },
  };
})();
