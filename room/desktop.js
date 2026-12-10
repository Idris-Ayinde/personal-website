// The desktop on the room's monitor: a clock, and files that open the site's pages.
// Opening a file zooms the camera into the screen (room/runtime.js, LRRoom.enter), fades to the
// site's background and then loads the page.
(function () {
  'use strict';
  var page = document.getElementById('page');
  if (!page) return;
  var W = 1280, H = 720;

  // The runtime replaces this with the real mapping through the camera.
  window.PageSpace = window.PageSpace || {
    point: function (e) {
      var r = page.getBoundingClientRect();
      return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
    }
  };
  function repaint() {
    function go() { if (window.PageSpace.repaint) window.PageSpace.repaint(); }
    go(); setTimeout(go, 160); setTimeout(go, 420);
  }

  /* ---------- clock ---------- */
  var clock = page.querySelector('.dk-clock');
  function tick() {
    var now = new Date();
    clock.textContent = now.toLocaleTimeString(document.documentElement.lang === 'fr' ? 'fr-CA' : 'en-US', { hour: '2-digit', minute: '2-digit' });
    repaint();
    setTimeout(tick, (60 - now.getSeconds()) * 1000 + 50);
  }
  tick();

  /* ---------- language ---------- */
  var toggle = document.querySelector('.lang-toggle');
  if (toggle) toggle.addEventListener('click', function () { setTimeout(function () { tick(); repaint(); }, 0); });

  /* ---------- opening files ---------- */
  var fade = document.getElementById('fade'), busy = false;
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function open(href) {
    if (busy) return;
    busy = true;
    var room = window.LRRoom, ready = document.body.classList.contains('ready');
    if (calm || !room || !ready) { location.href = href; return; }
    room.enter(1.2, function () {
      fade.classList.add('on');
      setTimeout(function () { location.href = href; }, 460);
    });
  }

  Array.prototype.forEach.call(page.querySelectorAll('.dk-file'), function (a) {
    if (a.target === '_blank') return;   // outside links open in a new tab, with no zoom
    var hint = document.createElement('link');
    hint.rel = 'prefetch'; hint.href = a.getAttribute('href');
    document.head.appendChild(hint);
    a.addEventListener('click', function (e) {
      // let the browser handle a new tab or window
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      open(a.getAttribute('href'));
    });
  });

  // Esc goes straight to the site, like the skip link
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !busy) location.href = 'home.html';
  });

  // coming back with the Back button: the browser may restore the page as it was left, zoomed in and faded
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    busy = false;
    fade.classList.remove('on');
    if (window.LRRoom) window.LRRoom.reset();
  });
})();
