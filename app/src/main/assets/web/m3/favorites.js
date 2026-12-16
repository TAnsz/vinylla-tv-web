/* 我的收藏页（M3 自建，二级页）：读 VinyllaFav.all()（localStorage vinylla:favorites，完整 musicInfo 数组），
   行式列表（封面+歌名+歌手+时长）；OK 点歌即播（playIndex(i, list) → player.html）。
   空态「还没有收藏，在播放页按 ♥ 收藏当前歌曲」；BACK → 歌单页（焦点记忆回「收藏」chip）。
   焦点区：fav:back(1) / fav:list(yN，滚动按 key 算 offset，禁 scrollIntoView)。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp, Fav = window.VinyllaFav;
  var listEl = document.getElementById('list');
  var countEl = document.getElementById('f-count');
  var emptyEl = document.getElementById('empty');
  var backBtn = document.getElementById('back');

  function log(m) { if (N && N.log) N.log('i', 'fav ' + m); }
  function fmt(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function ph(id) { return (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(id) : 'img/ph-1.svg'); }
  function normalize(it) {
    return {
      id: it.id, source: it.source,
      title: it.name || it.title || '', artist: it.singer || it.artist || '',
      album: it.albumName || it.album || '', duration: it.interval || it.duration || 0,
      img: it.img || it.cover || '', info: it
    };
  }

  function render(focusTarget) {
    var raw = Fav ? Fav.all() : [];
    var list = raw.map(normalize);
    countEl.textContent = '共 ' + raw.length + ' 首收藏';
    emptyEl.style.display = raw.length ? 'none' : 'flex';
    listEl.innerHTML = '';
    raw.forEach(function (it, i) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'f-row';
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.setAttribute('data-nav-key', 'fav:list:' + i);
      row.innerHTML = '<img src="' + esc(it.img || ph(it.id || it.title)) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
        '<span class="meta"><span class="t">' + esc(it.name || it.title || '') + '</span><span class="a">' + esc(it.singer || it.artist || '') + '</span></span>' +
        '<span class="d">' + fmt(it.interval || it.duration || 0) + '</span>' +
        '<span class="material-symbols-outlined heart">favorite</span>';
      row.onclick = function () {
        log('play fav row ' + i + ' id=' + it.id);
        if (A) A.playIndex(i, list);
        else location.href = 'player.html';
      };
      listEl.appendChild(row);
    });
    if (F) {
      F.defineArea('fav:back', { axis: 'x', itemCount: 1, exitKeys: { down: 'fav:list' } });
      F.setItems('fav:back', ['fav:back:0']);
    F.defineArea('fav:list', { axis: 'y', itemCount: list.length, exitKeys: { up: 'fav:back', left: 'fav:back' } });
      F.setItems('fav:list', list.map(function (_, i) { return 'fav:list:' + i; }));
      if (focusTarget) {
        if (F.current() === focusTarget) F.focus(focusTarget === 'fav:back:0' ? 'fav:list:0' : 'fav:back:0');
        F.focus(focusTarget);
      }
    }
  }

  backBtn.onclick = function () { location.href = 'playlist.html'; };
  window.onBack = function () { location.href = 'playlist.html'; return true; };

  var raw = Fav ? Fav.all() : [];
  render(null);
  if (F) {
    var fk = raw.length ? 'fav:list:0' : 'fav:back:0';
    if (F.focusExact) F.focusExact(fk); else F.focus(fk);
  }
  log('ready fav=' + raw.length);
})();
