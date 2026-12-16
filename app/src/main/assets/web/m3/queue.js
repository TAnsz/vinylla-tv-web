/* 播放队列页（M3 自建，二级页）：
   列出 VinyllaApp 的当前队列（封面+歌名+歌手+时长），当前播放项高亮（浅底+左 4px 竖条 = 选中态，无环）
   OK 切歌；「移除选中」删上次在列表里焦点的那一项；「清空队列」弹确认（焦点困在确认区）；
   BACK：确认开着 → 关确认回「清空」按钮；否则回播放页（焦点记忆让 player 的「队列」键重新获焦）。
   焦点区：q:back(1) / q:actions(2) / q:list(yN，滚动按 key 算 offset，禁 scrollIntoView) / q:confirm(2)。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;
  var listEl = document.getElementById('list');
  var countEl = document.getElementById('q-count');
  var emptyEl = document.getElementById('empty');
  var confirmEl = document.getElementById('confirm');
  var backBtn = document.getElementById('back');
  var removeBtn = document.getElementById('act-remove');
  var clearBtn = document.getElementById('act-clear');
  var cfCancel = document.getElementById('cf-cancel');
  var cfOk = document.getElementById('cf-ok');
  var renderedLen = -1;
  var lastRow = 0;

  function log(m) { if (N && N.log) N.log('i', 'queue ' + m); }
  function q() { return (A && A.queue) ? A.queue() : []; }
  function cur() { return A ? A.currentIndex() : -1; }
  function fmt(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function ph(id) { return (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(id) : 'img/ph-1.svg'); }

  function countText() {
    var list = q();
    if (!list.length) return '队列 0 首';
    return '队列 ' + list.length + ' 首 · 正在播放 第 ' + (cur() + 1) + ' 首';
  }

  function render(focusTarget) {
    var list = q();
    renderedLen = list.length;
    countEl.textContent = countText();
    emptyEl.style.display = list.length ? 'none' : 'flex';
    listEl.innerHTML = '';
    list.forEach(function (it, i) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'q-row' + (i === cur() ? ' q-cur' : '');
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.setAttribute('data-nav-key', 'q:list:' + i);
      row.innerHTML = '<span class="material-symbols-outlined curic">graphic_eq</span>' +
        '<img src="' + esc(it.img || ph(it.id || it.title)) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
        '<span class="meta"><span class="t">' + esc(it.title || '') + '</span><span class="a">' + esc(it.artist || '') + '</span></span>' +
        '<span class="d">' + fmt(it.duration) + '</span>';
      row.onclick = function () {
        log('play row ' + i + ' id=' + it.id);
        lastRow = i;
        if (A) A.playIndex(i);
      };
      listEl.appendChild(row);
    });
    if (F) {
      F.defineArea('q:back', { axis: 'x', itemCount: 1, exitKeys: { right: 'q:actions', down: 'q:list' } });
      F.setItems('q:back', ['q:back:0']);
      F.defineArea('q:actions', { axis: 'x', itemCount: 2, exitKeys: { left: 'q:back', down: 'q:list' } });
      F.setItems('q:actions', ['q:actions:0', 'q:actions:1']);
    F.defineArea('q:list', { axis: 'y', itemCount: list.length, exitKeys: { up: 'q:actions', left: 'q:back' } });
      F.setItems('q:list', list.map(function (_, i) { return 'q:list:' + i; }));
      if (focusTarget) {
        // 重渲染把焦点元素换成了新 DOM：先挪到别处再回目标，force 重新打 data-focused
        if (F.current() === focusTarget) F.focus(focusTarget === 'q:back:0' ? 'q:actions:0' : 'q:back:0');
        F.focus(focusTarget);
      }
    }
  }

  function paintCurrent() {
    var rows = listEl.querySelectorAll('.q-row');
    if (rows.length !== q().length) { render(null); return; }
    Array.prototype.forEach.call(rows, function (r, i) { r.classList.toggle('q-cur', i === cur()); });
    countEl.textContent = countText();
  }
  setInterval(paintCurrent, 500);

  function focusAfterRemove(prefer) {
    var list = q();
    if (!list.length) { if (F) F.focus('q:actions:0'); return; }
    var i = Math.max(0, Math.min(prefer == null ? cur() : prefer, list.length - 1));
    lastRow = i;
    render('q:list:' + i);
  }

  backBtn.onclick = function () { location.href = 'player.html'; };
  removeBtn.onclick = function () {
    var list = q();
    if (!list.length) { log('remove ignore: empty'); return; }
    var i = Math.max(0, Math.min(lastRow == null ? cur() : lastRow, list.length - 1));
    log('remove row ' + i + ' id=' + list[i].id);
    if (A && A.removeAt) A.removeAt(i);
    focusAfterRemove(Math.min(i, q().length - 1));
  };

  function openConfirm() {
    confirmEl.classList.add('open');
    if (F) {
      F.defineArea('q:confirm', { axis: 'x', itemCount: 2, exitKeys: {} });
      F.setItems('q:confirm', ['q:confirm:0', 'q:confirm:1']);
      F.focus('q:confirm:0');
    }
  }
  function closeConfirm() {
    confirmEl.classList.remove('open');
    if (F) F.focus('q:actions:1');
  }
  clearBtn.onclick = function () { log('ask clear confirm'); openConfirm(); };
  cfCancel.onclick = function () { log('clear cancel'); closeConfirm(); };
  cfOk.onclick = function () {
    log('clear confirm n=' + q().length);
    if (A && A.clearQueue) A.clearQueue();
    closeConfirm();
    render('q:actions:0');
  };

  window.onFocusEnter = function (key) {
    if (key && key.indexOf('q:list:') === 0) lastRow = parseInt(key.split(':')[2], 10) || 0;
  };
  window.onBack = function () {
    if (confirmEl.classList.contains('open')) { closeConfirm(); return true; }
    location.href = 'player.html';
    return true;
  };

  // init
  lastRow = Math.max(0, cur());
  render(null);
  if (F) {
    var startKey = q().length ? ('q:list:' + Math.max(0, cur())) : 'q:back:0';
    if (F.focusExact) F.focusExact(startKey); else F.focus(startKey);
  }
  log('ready queue=' + q().length + ' cur=' + cur());
})();
