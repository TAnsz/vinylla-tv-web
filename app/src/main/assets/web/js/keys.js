/* 方向键 → VinyllaNav.move；OK(KeyUp+byKey) → press；BACK → back（壳裁决退出） */
(function () {
  var pressed = false, byKey = false;
  var MAP = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
              38: 'up', 40: 'down', 37: 'left', 39: 'right' };
  document.addEventListener('keydown', function (e) {
    var dir = MAP[e.key] || MAP[e.keyCode];
    if (dir) { e.preventDefault(); window.VinyllaNav && window.VinyllaNav.move(dir); return; }
    var code = e.keyCode || e.which;
    if (code === 13 || code === 23) { // OK / DPAD center / media play-pause (23)
      if (!pressed) { pressed = true; byKey = true; }
      e.preventDefault();
    }
  });
  document.addEventListener('keyup', function (e) {
    var code = e.keyCode || e.which;
    if ((code === 13 || code === 23) && pressed && byKey) {
      pressed = false; byKey = false;
      window.VinyllaNav && window.VinyllaNav.press();
      e.preventDefault();
    }
  });
  document.addEventListener('keydown', function (e) {
    if ((e.keyCode || e.which) === 4 || e.key === 'Backspace') { // BACK
      e.preventDefault();
      if (window.onBack) { if (window.onBack() !== false) history.back(); }
      else history.back();
    }
  });
})();
