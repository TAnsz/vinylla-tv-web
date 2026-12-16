/* 语音搜索结果选择页（F19）：壳收到 MEDIA_PLAY_FROM_SEARCH 的 query → __nativeVoiceQuery → 跳到本页 ?q=
   → /api/search?kw= → 结果选择（数字键 1–N 直接播第 N 首 / OK 播选中 / BACK 取消回原页）。
   只有 1 首 → 直接播放不弹列表。焦点区 vs:list(axis:y，滚动按 key 算 offset)。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;
  var listEl = document.getElementById('vs-list');
  var queryEl = document.getElementById('vs-query');
  var headEl = document.getElementById('vs-headline');
  var emptyEl = document.getElementById('vs-empty');
  var items = [];
  var query = '';

  function log(m) { if (N && N.log) N.log('i', 'voice ' + m); }
  function fmt(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function normalize(it) {
    return { id: it.id, source: it.source, title: it.name || it.title || '', artist: it.singer || it.artist || '',
      album: it.albumName || '', duration: it.interval || it.duration || 0, img: it.img || '', info: it };
  }
  function qs(k) { var m = new RegExp('[?&]' + k + '=([^&]*)').exec(location.search); return m ? decodeURIComponent(m[1]) : ''; }

  function playIndex(i) {
    if (i < 0 || i >= items.length) return;
    log('choose ' + (i + 1) + ' id=' + items[i].id);
    if (A) A.playIndex(i, items);
    else location.href = 'player.html';
  }

  function showEmpty(big, sub) {
    emptyEl.style.display = 'flex';
    document.getElementById('vs-empty-big').textContent = big;
    document.getElementById('vs-empty-sub').textContent = sub || '';
  }

  function render(list) {
    items = list.map(normalize);
    headEl.textContent = '找到 ' + items.length + ' 首，说「第几首」或按数字键选择';
    listEl.innerHTML = '';
    items.forEach(function (it, i) {
      var row = document.createElement('div');
      row.className = 'result-row lp-row';
      row.setAttribute('data-focusable', '');
      row.setAttribute('tabindex', '-1');
      row.setAttribute('data-nav-key', 'vs:list:' + i);
      row.innerHTML = '<span class="lp-num">' + (i + 1) + '</span>' +
        (it.img ? '<img src="' + esc(it.img) + '" alt="" onerror="this.style.visibility=\'hidden\'">' : '') +
        '<div class="lp-meta"><div class="lp-t">' + esc(it.title) + '</div><div class="lp-a">' + esc(it.artist) + (it.album ? ' · ' + esc(it.album) : '') + '</div></div>' +
        '<span class="lp-d">' + fmt(it.duration) + '</span>';
      row.onclick = function () { playIndex(i); };
      listEl.appendChild(row);
    });
    if (F) {
      F.defineArea('vs:list', { axis: 'y', itemCount: items.length, exitKeys: {} });
      F.setItems('vs:list', items.map(function (_, i) { return 'vs:list:' + i; }));
      if (F.focusExact) F.focusExact('vs:list:0'); else F.focus('vs:list:0');
    }
  }

  function run(q) {
    query = String(q || '').trim();
    queryEl.textContent = query || '—';
    document.title = 'VINYLLA TV — 语音搜索：' + query;
    emptyEl.style.display = 'none';
    listEl.innerHTML = '';
    if (!query) { headEl.textContent = '没有收到语音关键词'; showEmpty('没有收到语音关键词', '对小爱说「用黑胶TV播放 歌名」'); return; }
    if (!N || !N.api) { headEl.textContent = '网络未接入'; showEmpty('搜索不可用', '壳未接入网络'); return; }
    headEl.textContent = '正在搜索「' + query + '」…';
    log('search q=' + query);
    N.api('/api/search', { kw: query, page: 1, limit: 8 }).then(function (res) {
      var d = (res && res.data) || {};
      var list = (d.list || d.songs || []).slice(0, 8);   // 设计：数字键 1–8、列表最多 8 项
      log('hits=' + list.length);
      if (!list.length) { headEl.textContent = '没有找到「' + query + '」'; showEmpty('没有找到「' + query + '」', '说「返回」再试一次'); return; }
      if (list.length === 1) { items = list.map(normalize); log('single → direct play id=' + items[0].id); playIndex(0); return; }
      render(list);
    }).catch(function (e) {
      log('search fail code=' + (e && e.code));
      headEl.textContent = '搜索失败 code=' + (e && e.code);
      showEmpty('搜索失败（' + ((e && e.code) || '网络错误') + '）', (e && e.msg) || '');
    });
  }

  // 数字键 1–8 直接播放第 N 首（壳把数字键转成 digitN → nav → onDigit）
  window.onDigit = function (d) {
    if (!d || d < 1 || d > items.length) return;
    playIndex(d - 1);
  };
  window.onBack = function () {
    log('cancel');
    // 语音页可能是广播到达时从冷启/任意页跳入的，history 栈不保证有上一页；显式回首页，避免退出到别的 App
    location.href = 'home.html';
    return true;
  };
  // 已在本页时又收到语音 query（壳直接派发事件，不跳页）
  window.addEventListener('vinylla:voice', function (e) { run(e.detail); });

  run(qs('q'));
})();
