/* M3 搜索页（search.html 设计稿原样）：胶囊搜索框 + QWERTY 键盘 + 结果列表
   键盘输入写进 #search-query-text；#kbd-search → /api/search?kw= → 渲染 #result-list
   焦点：显式 navTable（box / row1..row4 / results），左右在行首尾停住，不做几何猜测 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native;
  var QKEY = 'vinylla:searchQ';
  var LAST = 'vinylla:searchLast';   // 上一次点开的结果 id：从播放页 BACK 回来要回到同一首
  var HIST_KEY = 'vinylla:searchHistory';  // 搜索历史（最多 8 条）
  var q = '';
  try { q = sessionStorage.getItem(QKEY) || ''; } catch (e) {}
  var qEl = document.getElementById('search-query-text');
  var listEl = document.getElementById('result-list');
  var countEl = document.getElementById('result-count');
  var box = document.getElementById('search-box') || document.querySelector('main > div');
  var clearBtn = document.getElementById('clear-search-btn');

  function log(m) { if (N && N.log) N.log('i', 'search ' + m); }
  function paint() { qEl.textContent = q; try { sessionStorage.setItem(QKEY, q); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function fmt(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }

  // ---- 键盘 ----
  var rows = ['kbd-row1', 'kbd-row2', 'kbd-row3', 'kbd-row4'].map(function (id) { return document.getElementById(id); });
  Array.prototype.forEach.call(document.querySelectorAll('.kbd-key'), function (k) {
    var ch = k.textContent.trim();
    if (!ch) return;
    k.onclick = function () { q += ch.toLowerCase(); paint(); };
  });
  var bs = document.getElementById('kbd-backspace');
  var sp = document.getElementById('kbd-space');
  var go = document.getElementById('kbd-search');
  if (bs) bs.onclick = function () { q = q.slice(0, -1); paint(); };
  if (sp) sp.onclick = function () { q += ' '; paint(); };
  if (go) go.onclick = function () { search(); };
  if (clearBtn) clearBtn.onclick = function () { q = ''; paint(); if (hist().length) showHistory(); else showEmpty('还没有输入关键词'); };

  function showEmpty(text) {
    listEl.innerHTML = '<div class="is-empty bg-surface-container rounded-[20px]">' +
      '<div class="font-headline-sm text-headline-sm">' + esc(text) + '</div>' +
      '<div class="font-label-lg text-label-lg text-on-surface-variant">用键盘输入歌名或歌手，按「搜索」</div></div>';
    if (countEl) countEl.textContent = '共 0 首单曲';
    syncResults();
  }

  function hist() {
    try { var a = JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function pushHist(kw) {
    kw = String(kw || '').trim(); if (!kw) return;
    var a = hist().filter(function (x) { return x !== kw; });
    a.unshift(kw); if (a.length > 8) a = a.slice(0, 8);
    try { localStorage.setItem(HIST_KEY, JSON.stringify(a)); } catch (e) {}
  }
  /** D12：空态显示最近搜索（点一条直接搜） */
  function showHistory() {
    var list = hist();
    if (!list.length) { showEmpty('还没有输入关键词'); return; }
    listEl.innerHTML = '';
    var keys = [];
    list.forEach(function (kw, i) {
      var row = document.createElement('div');
      row.className = 'flex items-center gap-4 h-[96px] px-4 rounded-[16px] bg-surface-container';
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.innerHTML = '<span class="material-symbols-outlined text-on-surface-variant">history</span>' +
        '<span class="font-label-lg text-label-lg text-on-surface flex-1 truncate">' + esc(kw) + '</span>' +
        '<span class="font-label-sm text-label-sm text-on-surface-variant">搜索</span>';
      row.onclick = function () { log('history pick ' + kw); q = kw; paint(); search(); };
      listEl.appendChild(row);
      keys.push('s:results:h' + i);
    });
    if (countEl) countEl.textContent = '最近搜索 ' + list.length + ' 条';
    if (F) {
      F.defineArea('s:results', { axis: 'y', itemCount: keys.length, exitKeys: { up: 's:row4', left: 'm3:rail' } });
      F.setItems('s:results', keys);
    }
  }

  function normalize(it) {
    return { id: it.id, source: it.source, title: it.name || it.title || '', artist: it.singer || it.artist || '',
      album: it.albumName || '', duration: it.interval || it.duration || 0, img: it.img || '',
      info: it };   // 原始 musicInfo 留着，取址要传（mg 只给 id 会 422）
  }
  function ph(id) { return (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(id) : 'img/ph-1.svg'); }

  function fixture() {
    return [
      { id: '1', source: 'tx', title: '晴天', artist: '周杰伦', album: '叶惠美', duration: 269 },
      { id: '2', source: 'tx', title: '七里香', artist: '周杰伦', album: '七里香', duration: 296 },
      { id: '3', source: 'tx', title: '消愁', artist: '毛不易', album: '平凡的一天', duration: 257 }
    ];
  }

  function render(list, tag) {
    listEl.innerHTML = '';
    var keys = [];
    list.slice(0, 12).forEach(function (s, i) {
      var row = document.createElement('div');
      row.className = 'flex items-center gap-4 h-[96px] px-4 rounded-[16px] bg-surface-container';
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.innerHTML =
        '<img class="w-[48px] h-[48px] rounded-[10px] object-cover flex-shrink-0" src="' + esc(s.img || ph(s.id || s.title)) + '"/>' +
        '<div class="flex flex-col min-w-0 flex-1"><span class="font-label-lg text-label-lg truncate">' + esc(s.title) + '</span>' +
        '<span class="font-label-sm text-label-sm text-on-surface-variant truncate">' + esc(s.artist) + (s.album ? ' · ' + esc(s.album) : '') + '</span></div>' +
        '<span class="font-label-sm text-label-sm text-on-surface-variant">' + fmt(s.duration) + '</span>';
      row.onclick = function () {
        log('play result ' + i + ' ' + s.title);
        try { sessionStorage.setItem(LAST, String(s.id || i)); } catch (e) {}
        if (window.VinyllaApp) window.VinyllaApp.playIndex(i, list);
        else location.href = 'player.html';
      };
      listEl.appendChild(row);
      // 焦点记忆用「歌曲 id」做 key，不用下标：从播放页返回时结果顺序可能变（多平台并行合并），
      // 用下标会回到另一首（实测踩过）。
      keys.push('s:results:' + (s.id || i));
    });
    if (countEl) countEl.textContent = '共 ' + list.length + ' 首单曲' + (tag ? '（' + tag + '）' : '');
    if (F) {
    F.defineArea('s:results', { axis: 'y', itemCount: keys.length, exitKeys: { up: 's:row4', left: 'm3:rail' } });
      F.setItems('s:results', keys);
      // 从播放页返回时焦点回到刚才点开的那一首。列表是异步重建的，空态那时会把 nav 记忆清掉，
      // 所以页面自己再记一份「上次点开的 id」，按 id 找回（顺序变了也不会回错歌）。
      var remember = null;
      try { remember = sessionStorage.getItem(LAST); } catch (e) {}
      var keepKey = remember ? ('s:results:' + remember) : null;
      // 「上次点开的这首」优先于 nav 的旧记忆（旧记忆可能是更早一次停留的项）
      var restored = (keepKey && keys.indexOf(keepKey) >= 0) ? F.focus(keepKey) : false;
      if (!restored) restored = F.restore('s:results');
      if (!restored && keys.length) F.focus(keys[0]);
    }
  }

  function syncResults() {
    if (F) { F.defineArea('s:results', { axis: 'y', itemCount: 0, exitKeys: { up: 's:row4', left: 'm3:rail' } }); F.setItems('s:results', []); }
  }

  function search() {
    var kw = q.trim();
    if (!kw) { showEmpty('还没有输入关键词'); return; }
    log('search kw=' + kw);
    pushHist(kw);
    if (!N || !N.api) { render(fixture(), '离线数据'); if (window.VinyllaOffline) window.VinyllaOffline(true, '离线数据'); return; }
    N.api('/api/search', { kw: kw, page: 1, limit: 12 }).then(function (res) {
      var d = (res && res.data) || {};
      if (d.errors && d.errors.length) log('部分平台失败 ' + JSON.stringify(d.errors).slice(0, 120)); // 只记日志
      var list = (d.list || d.songs || []).map(normalize);
      log('hits=' + list.length);
      if (!list.length) { showEmpty('没有找到「' + kw + '」相关单曲'); return; }
      render(list, null);
    }).catch(function (e) {
      log('search fail code=' + (e && e.code) + ' → 回退本地');
      render(fixture(), '离线数据');
      if (window.VinyllaOffline) window.VinyllaOffline(true, '离线数据');
    });
  }

  // ---- 焦点区（显式 navTable）----
  function wireFocus() {
    if (box) { box.id = 'search-box'; box.setAttribute('data-focusable', ''); box.setAttribute('tabindex', '-1'); }
    var rowEls = rows.filter(Boolean);
    rowEls.forEach(function (r, i) { r.id = 'kbd-row' + (i + 1); });
    var counts = rowEls.map(function (r) { return r.children.length; });

    // 开发期断言（只 console.warn，不 throw、不弹 UI）：四行键数必须是 10/9/8/2。
    // 将来谁把 counts 改成硬编码或改了稿子，这一行立刻暴露。
    var EXPECT = [10, 9, 8, 2];
    log('kbd counts=' + counts.join('/') + ' expect=' + EXPECT.join('/'));
    counts.forEach(function (n, i) {
      if (n !== EXPECT[i]) {
        var msg = 'kbd-row' + (i + 1) + ' 键数 ' + n + ' ≠ 期望 ' + EXPECT[i] + '（键盘与稿子不一致）';
        log('WARN ' + msg);
        if (window.console) window.console.warn('[vinylla] ' + msg);
      }
    });

    F.defineArea('s:box', { axis: 'x', itemCount: 1, exitKeys: { down: 's:row1', left: 'm3:rail' } });
    F.setItems('s:box', ['s:box:0']);
    rowEls.forEach(function (r, i) {
      var id = 's:row' + (i + 1);
      Array.prototype.forEach.call(r.children, function (b, j) {
        b.setAttribute('data-focusable', '');
        b.setAttribute('tabindex', '-1');
      });
      F.defineArea(id, { axis: 'x', itemCount: counts[i],
        exitKeys: i === 0 ? { up: 's:box', down: 's:row2', left: 'm3:rail' } : (i < rowEls.length - 1 ? { up: 's:row' + i, down: 's:row' + (i + 2), left: 'm3:rail' } : { up: 's:row' + i, down: 's:results', left: 'm3:rail' }) });
      F.setItems(id, Array.from({ length: counts[i] }, function (_, j) { return id + ':' + j; }));
    });
    if (F.focusExact) F.focusExact('s:box:0'); else F.focus('s:box:0');
  }

  paint();
  wireFocus();
  if (q.trim()) { search(); } else if (hist().length) { showHistory(); } else { showEmpty('还没有输入关键词'); }
  window.onBack = function () { location.href = 'home.html'; return true; };
})();
