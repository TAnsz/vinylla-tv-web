/* 榜单详情页（B7，M3 语言自建）：/api/toplist?source=&id=&page=1 全量歌曲列表；
   OK 点歌即播并进播放页；BACK 回排行榜（焦点记忆回原榜单行）；焦点区 cd:back / cd:list(yN，按 key 滚动)。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;
  function qs(k) { var m = new RegExp('[?&]' + k + '=([^&]*)').exec(location.search); return m ? decodeURIComponent(m[1]) : ''; }
  var SOURCE = qs('source') || 'tx', ID = qs('id'), NAME = qs('name') || '榜单详情';
  var nameEl = document.getElementById('cd-name'), countEl = document.getElementById('cd-count'), listEl = document.getElementById('list'), emptyEl = document.getElementById('empty'), backBtn = document.getElementById('back');
  var items = [];
  function log(m) { if (N && N.log) N.log('i', 'cd ' + m); }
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
    F.defineArea('cd:back', { axis: 'x', itemCount: 1, exitKeys: {} });
    F.setItems('cd:back', ['cd:back:0']);
    if (F.focusExact) F.focusExact('cd:back:0'); else F.focus('cd:back:0');
  }
  function render(raw) {
    items = raw.map(normalize);
    countEl.textContent = items.length + ' 首';
    listEl.innerHTML = '';
    items.forEach(function (it, i) {
      var row = document.createElement('div');
      row.className = 'lp-row';
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.setAttribute('data-nav-key', 'cd:list:' + i);
      row.innerHTML = '<span class="lp-num">' + (i + 1) + '</span>' +
        '<img src="' + esc(it.img || ph(it.id || it.title)) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
        '<div class="lp-meta"><div class="lp-t">' + esc(it.title) + '</div><div class="lp-a">' + esc(it.artist) + (it.album ? ' · ' + esc(it.album) : '') + '</div></div>' +
        '<span class="lp-d">' + fmt(it.duration) + '</span>';
      row.onclick = function () { log('play ' + i + ' id=' + it.id); if (A) A.playIndex(i, items); else location.href = 'player.html'; };
      listEl.appendChild(row);
    });
    if (F) {
      F.defineArea('cd:back', { axis: 'x', itemCount: 1, exitKeys: { down: 'cd:list' } });
      F.setItems('cd:back', ['cd:back:0']);
      F.defineArea('cd:list', { axis: 'y', itemCount: items.length, exitKeys: { up: 'cd:back', left: 'cd:back' } });
      F.setItems('cd:list', items.map(function (_, i) { return 'cd:list:' + i; }));
      // 从榜单行进来的二级页：稳定落在「返回」，不自动跳进列表
      if (F.focusExact) F.focusExact('cd:back:0'); else F.focus('cd:back:0');
    }
  }

  nameEl.textContent = NAME;
  backBtn.setAttribute('data-nav-key', 'cd:back:0');
  backBtn.onclick = function () { location.href = 'charts.html'; };
  window.onBack = function () { location.href = 'charts.html'; return true; };
  regBackOnly();   // 数据未回前先占住焦点区（稳定落点 cd:back:0）

  if (!N || !N.api || !ID) {
    countEl.textContent = '—';
    showEmpty('取不到榜单', '缺少榜单 id 或网络未接入');
    regBackOnly();
    return;
  }
  log('load source=' + SOURCE + ' id=' + ID);
  N.api('/api/toplist', { source: SOURCE, id: ID, page: 1 }).then(function (res) {
    var d = (res && res.data) || {};
    var list = d.list || d.items || d.songs || (Array.isArray(d) ? d : []);
    log('got ' + list.length);
    if (!list.length) { countEl.textContent = '0 首'; showEmpty('这个榜单是空的', '上游暂无数据'); regBackOnly(); return; }
    render(list);
  }).catch(function (e) {
    var code = e && e.code;
    log('detail fail code=' + code + ' msg=' + (e && e.msg));
    countEl.textContent = '—';
    showEmpty('取不到榜单（' + (code || '网络错误') + '）', (e && e.msg) || '');
    regBackOnly();
  });
})();
