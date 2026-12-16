/* M3 排行榜（charts.html 设计稿原样）：5 个榜单行 + 底部三键
   数据：/api/toplist/boards?source=tx 建榜 → /api/toplist?source=tx&id=<board> 取前三名真实歌曲名
   失败回退设计稿本地内容 + 「离线数据」角标，不弹错误框。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;

  var rows = Array.prototype.slice.call(document.querySelectorAll('button.chart-row'));
  var footer = document.querySelector('footer');
  var main = document.querySelector('main');
  var SOURCE = 'tx';

  function log(m) { if (N && N.log) N.log('i', 'ch ' + m); }
  var BOARDS_KEY = 'vinylla:cache:boards', CACHE_TTL = 60000;
  function cacheGet(k) {
    try {
      var o = JSON.parse(sessionStorage.getItem(k) || 'null');
      if (o && o.data && (Date.now() - o.at) < CACHE_TTL) return o.data;
    } catch (e) {}
    return null;
  }
  function cachePut(k, data) {
    try { sessionStorage.setItem(k, JSON.stringify({ at: Date.now(), data: data })); } catch (e) {}
  }

  function fmtTop3(list) {
    return list.slice(0, 3).map(function (s, i) {
      var nm = s.name || s.title || '';
      var ar = s.singer || s.artist || '';
      return '<strong class="' + (i === 0 ? 'text-primary' : 'text-on-surface') + ' font-semibold mr-1.5">' + (i + 1) + '</strong>' +
        esc(nm) + (ar ? ' · ' + esc(ar) : '');
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function setRowTop3(row, list) {
    var spans = row.querySelectorAll('span.truncate');
    var html = fmtTop3(list || []);
    Array.prototype.forEach.call(spans, function (sp, i) {
      if (html[i] != null) sp.innerHTML = html[i];
    });
  }

  function loadBoard(row, board) {
    if (!N || !N.api || !board) return;
    N.api('/api/toplist', { source: SOURCE, id: board.id, page: 1 })
      .then(function (res) {
        var d = (res && res.data) || {};
        var list = d.list || d.items || d.songs || (Array.isArray(d) ? d : []);
        log('board ' + board.id + ' songs=' + list.length);
        if (list.length) setRowTop3(row, list);
      })
      .catch(function (e) {
        log('board ' + (board && board.id) + ' fail code=' + (e && e.code));
        if (window.VinyllaOffline) window.VinyllaOffline(true, '离线数据');
      });
  }

  /** 第 6 个榜起动态建行：沿用静态行的设计类（不写死 5 行） */
  function buildRow(i) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chart-row tv-card w-full bg-surface-container p-space-md flex items-center justify-between gap-gutter text-left hover:bg-surface-container-high focus:outline-none transition-colors';
    btn.setAttribute('data-idx', String(i));
    btn.innerHTML =
      '<div class="flex items-center gap-space-md min-w-0 flex-1">' +
        '<img class="w-16 h-16 rounded-xl object-cover flex-shrink-0" src="img/c1.jpg" onerror="this.style.display=\'none\'"/>' +
        '<div class="flex flex-col gap-1 min-w-0 flex-1">' +
          '<h2 class="font-headline-sm text-headline-sm text-on-surface">—</h2>' +
          '<div class="flex items-center gap-space-lg text-on-surface-variant font-body-sm text-body-sm truncate">' +
            '<span class="truncate"><strong class="text-primary font-semibold mr-1.5">1</strong>—</span>' +
            '<span class="truncate"><strong class="text-on-surface font-semibold mr-1.5">2</strong>—</span>' +
            '<span class="truncate"><strong class="text-on-surface font-semibold mr-1.5">3</strong>—</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<span class="material-symbols-outlined text-on-surface-variant text-3xl flex-shrink-0">chevron_right</span>';
    return btn;
  }

  function wireRows() {
    rows.forEach(function (row, i) {
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.onclick = function () {
        var id = row.dataset.board;
        var h = row.querySelector('h2, h3, .font-headline-sm');
        var nm = h ? h.textContent : '';
        log('open board ' + i + ' board=' + (id || '-'));
        if (id) {
          location.href = 'chart-detail.html?source=' + encodeURIComponent(SOURCE) + '&id=' + encodeURIComponent(id) + '&name=' + encodeURIComponent(nm);
        }
      };
    });
  }

  /** 接口返回 N 个榜：保留前 5 行 DOM（焦点绑定不断），多出的动态追加 */
  function applyBoards(arr) {
    var list = rows.length && rows[0].parentElement ? rows[0].parentElement : null;
    while (rows.length < arr.length && list) {
      var nr = buildRow(rows.length);
      list.appendChild(nr);
      rows.push(nr);
    }
    wireRows();
    rows.forEach(function (row, i) {
      var b = arr[i];
      if (!b) return;
      row.dataset.board = b.id;
      var h = row.querySelector('h2, h3, .font-headline-sm');
      if (h) h.textContent = b.name || String(b.id);
    });
    if (F) {
      F.defineArea('ch:rows', { axis: 'y', itemCount: rows.length, exitKeys: { up: 'm3:rail', down: 'ch:bottom', left: 'm3:rail' } });
      F.setItems('ch:rows', rows.map(function (_, i) { return 'ch:rows:' + i; }));
    }
    rows.forEach(function (row, i) { if (arr[i]) loadBoard(row, arr[i]); });
  }

  function loadBoards() {
    if (!N || !N.api) { if (window.VinyllaOffline) window.VinyllaOffline(true, '离线数据'); return; }
    var cached = cacheGet(BOARDS_KEY);
    if (cached && cached.length) {
      log('cache hit boards n=' + cached.length + ' → 先用缓存渲染');
      applyBoards(cached);
    }
    N.api('/api/toplist/boards', { source: SOURCE })
      .then(function (res) {
        var arr = Array.isArray(res && res.data) ? res.data : ((res && res.data && res.data.list) || []);
        log('boards=' + arr.length + ' rows(before)=' + rows.length);
        if (!arr.length) return;
        cachePut(BOARDS_KEY, arr);
        applyBoards(arr);
        log('rows(after)=' + rows.length + ' data-board=' + rows.map(function (r) { return r.dataset.board; }).join(','));
      })
      .catch(function (e) {
        log('boards fail code=' + (e && e.code) + (cached ? ' → 保留缓存' : ' → 保留设计稿 5 行'));
        if (!cached && window.VinyllaOffline) window.VinyllaOffline(true, '离线数据');
      });
  }

  wireRows();

  var footBtns = footer ? Array.prototype.slice.call(footer.querySelectorAll('button')) : [];
  footBtns.forEach(function (b) { b.setAttribute('data-focusable', ''); b.setAttribute('tabindex', '-1'); });
  if (footBtns[0] && A) footBtns[0].onclick = function () { A.playIndex(A.currentIndex() - 1, null, { nav: false }); };
  if (footBtns[1] && A) footBtns[1].onclick = function () { A.togglePlay(); };
  if (footBtns[2] && A) footBtns[2].onclick = function () { A.playIndex(A.currentIndex() + 1, null, { nav: false }); };

  if (rows.length && rows[0].parentElement) rows[0].parentElement.id = 'rows';
  if (footer) footer.id = 'bottom';

  if (F) {
    F.defineArea('ch:rows', { axis: 'y', itemCount: rows.length, exitKeys: { up: 'm3:rail', down: 'ch:bottom', left: 'm3:rail' } });
    F.setItems('ch:rows', rows.map(function (_, i) { return 'ch:rows:' + i; }));
    F.defineArea('ch:bottom', { axis: 'x', itemCount: footBtns.length, exitKeys: { up: 'ch:rows' } });
    F.setItems('ch:bottom', footBtns.map(function (_, i) { return 'ch:bottom:' + i; }));
    if (F.focusExact) F.focusExact('ch:rows:0'); else F.focus('ch:rows:0');
  }
  window.onBack = function () { location.href = 'home.html'; return true; };

  loadBoards();
})();
