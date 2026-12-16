/* 歌单详情页（B6，M3 语言自建）：/api/playlist/detail?source=&id= 列歌单内歌曲；
   OK 点歌即播并进播放页；空态（kw 不支持/空歌单）；BACK 回歌单广场；焦点区 pd:back / pd:list(yN，按 key 滚动)。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;
  function qs(k) { var m = new RegExp('[?&]' + k + '=([^&]*)').exec(location.search); return m ? decodeURIComponent(m[1]) : ''; }
  var SOURCE = qs('source') || 'tx', ID = qs('id'), NAME = qs('name') || '歌单详情';
  var nameEl = document.getElementById('pd-name'), countEl = document.getElementById('pd-count'), listEl = document.getElementById('list'), emptyEl = document.getElementById('empty'), backBtn = document.getElementById('back');
  var actsEl = document.getElementById('acts'), playAllBtn = document.getElementById('pd-playall'), enqueueBtn = document.getElementById('pd-enqueue');
  var items = [];
  function log(m) { if (N && N.log) N.log('i', 'pd ' + m); }
  function fmt(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function ph(id) { return (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(id) : 'img/ph-1.svg'); }
  function normalize(it) {
    return { id: it.id, source: it.source, title: it.name || it.title || '', artist: it.singer || it.artist || '',
      album: it.albumName || '', duration: it.interval || it.duration || 0, img: it.img || '', info: it };
  }
  function showEmpty(big, sub) {
    emptyEl.style.display = 'flex';
    document.getElementById('empty-big').textContent = big;
    document.getElementById('empty-sub').textContent = sub || '';
  }
  function regBackOnly() {
    if (!F) return;
    if (actsEl) actsEl.style.display = 'none';
    F.defineArea('pd:back', { axis: 'x', itemCount: 1, exitKeys: {} });
    F.setItems('pd:back', ['pd:back:0']);
    if (F.focusExact) F.focusExact('pd:back:0'); else F.focus('pd:back:0');
  }
  function render(raw) {
    items = raw.map(normalize);
    countEl.textContent = items.length + ' 首';
    if (actsEl) actsEl.style.display = '';
    listEl.innerHTML = '';
    items.forEach(function (it, i) {
      var row = document.createElement('div');
      row.className = 'lp-row';
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.setAttribute('data-nav-key', 'pd:list:' + i);
      row.innerHTML = '<span class="lp-num">' + (i + 1) + '</span>' +
        '<img src="' + esc(it.img || ph(it.id || it.title)) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
        '<div class="lp-meta"><div class="lp-t">' + esc(it.title) + '</div><div class="lp-a">' + esc(it.artist) + (it.album ? ' · ' + esc(it.album) : '') + '</div></div>' +
        '<span class="lp-d">' + fmt(it.duration) + '</span>';
      row.onclick = function () { log('play ' + i + ' id=' + it.id); if (A) A.playIndex(i, items); else location.href = 'player.html'; };
      listEl.appendChild(row);
    });
    if (F) {
      F.defineArea('pd:back', { axis: 'x', itemCount: 1, exitKeys: { down: 'pd:acts' } });
      F.setItems('pd:back', ['pd:back:0']);
      F.defineArea('pd:acts', { axis: 'x', itemCount: 2, exitKeys: { left: 'pd:back', down: 'pd:list' } });
      F.setItems('pd:acts', ['pd:acts:0', 'pd:acts:1']);
      F.defineArea('pd:list', { axis: 'y', itemCount: items.length, exitKeys: { up: 'pd:back', left: 'pd:back' } });
      F.setItems('pd:list', items.map(function (_, i) { return 'pd:list:' + i; }));
      // 从歌单卡进来的二级页：稳定落在「返回」，不再自动跳进列表第 0 行（也不吃旧记忆）
      if (F.focusExact) F.focusExact('pd:back:0'); else F.focus('pd:back:0');
    }
  }

  nameEl.textContent = NAME;
  backBtn.setAttribute('data-nav-key', 'pd:back:0');
  backBtn.onclick = function () { location.href = 'playlist.html'; };
  window.onBack = function () { location.href = 'playlist.html'; return true; };
  regBackOnly();   // 数据未回前先占住焦点区，避免 nav 的 autoArea 抢先绑定临时 key

  if (playAllBtn) playAllBtn.onclick = function () {
    if (!A || !items.length) return;
    log('play all n=' + items.length);
    A.playIndex(0, items);
  };
  if (enqueueBtn) enqueueBtn.onclick = function () {
    if (!A) return;
    var added = A.enqueue(items);
    log('enqueue +' + added + ' total=' + (A.queue() || []).length);
    if (A.toast) A.toast('已加入当前列表 +' + added + ' 首');
  };

  if (!N || !N.api || !ID) {
    countEl.textContent = '—';
    showEmpty('取不到歌单', '缺少歌单 id 或网络未接入');
    regBackOnly();
    return;
  }
  log('load source=' + SOURCE + ' id=' + ID);
  N.api('/api/playlist/detail', { source: SOURCE, id: ID, page: 1 }).then(function (res) {
    var d = (res && res.data) || {};
    if (d.name) nameEl.textContent = d.name;
    var list = d.list || [];
    log('got ' + list.length);
    if (!list.length) { countEl.textContent = '0 首'; showEmpty('这个歌单是空的', '平台不支持或暂无歌曲'); regBackOnly(); return; }
    render(list);
  }).catch(function (e) {
    var code = e && e.code;
    log('detail fail code=' + code + ' msg=' + (e && e.msg));
    countEl.textContent = '—';
    showEmpty('取不到歌单（' + (code || '网络错误') + '）', (e && e.msg) || '');
    regBackOnly();
  });
})();
