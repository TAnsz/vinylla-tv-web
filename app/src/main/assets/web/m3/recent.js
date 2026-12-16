/* 最近播放页（D13）：读 app.js 的 VinyllaApp.recent()（localStorage vinylla:recent ≤20 完整 musicInfo）；
   行式列表（封面/歌名/歌手/时长）；OK 点歌即播 → player.html；空态；BACK 回歌单。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;
  var listEl = document.getElementById('list'), countEl = document.getElementById('rc-count'), emptyEl = document.getElementById('empty'), backBtn = document.getElementById('back');
  function log(m) { if (N && N.log) N.log('i', 'recent ' + m); }
  function fmt(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function ph(id) { return (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(id) : 'img/ph-1.svg'); }
  function normalize(it) {
    return { id: it.id, source: it.source, title: it.name || it.title || '', artist: it.singer || it.artist || '',
      album: it.albumName || '', duration: it.interval || it.duration || 0, img: it.img || '', info: it };
  }
  var raw = (A && A.recent) ? A.recent() : [];
  var items = raw.map(normalize);
  countEl.textContent = '共 ' + items.length + ' 首';
  emptyEl.style.display = items.length ? 'none' : 'flex';
  items.forEach(function (it, i) {
    var row = document.createElement('div');
    row.className = 'lp-row';
    row.setAttribute('data-focusable', '');
    row.setAttribute('tabindex', '-1');
    row.setAttribute('data-nav-key', 'rc:list:' + i);
    row.innerHTML = '<img src="' + esc(it.img || ph(it.id || it.title)) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
      '<div class="lp-meta"><div class="lp-t">' + esc(it.title) + '</div><div class="lp-a">' + esc(it.artist) + '</div></div>' +
      '<span class="lp-d">' + fmt(it.duration) + '</span>';
    row.onclick = function () { log('play ' + i + ' id=' + it.id); if (A) A.playIndex(i, items); else location.href = 'player.html'; };
    listEl.appendChild(row);
  });
  backBtn.setAttribute('data-nav-key', 'rc:back:0');
  backBtn.onclick = function () { location.href = 'playlist.html'; };
  window.onBack = function () { location.href = 'playlist.html'; return true; };
  if (F) {
    F.defineArea('rc:back', { axis: 'x', itemCount: 1, exitKeys: { down: 'rc:list' } });
    F.setItems('rc:back', ['rc:back:0']);
    F.defineArea('rc:list', { axis: 'y', itemCount: items.length, exitKeys: { up: 'rc:back', left: 'rc:back' } });
    F.setItems('rc:list', items.map(function (_, i) { return 'rc:list:' + i; }));
    var rk = items.length ? 'rc:list:0' : 'rc:back:0';
    if (F.focusExact) F.focusExact(rk); else F.focus(rk);
  }
  log('ready n=' + items.length);
})();
