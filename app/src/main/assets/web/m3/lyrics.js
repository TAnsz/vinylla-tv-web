/* 歌词全屏：/api/lyrics 取词，当前行放大居中；滚动按「行 offset + 行高/2 − 舞台高/2」算，
   只写 transform: translateY(...)，零 scrollIntoView、零 scrollTop 猜测。480ms 缓动交给 CSS。 */
(function () {
  'use strict';
  var N = window.Native, A = window.VinyllaApp, F = window.VinyllaNav;
  var inner = document.getElementById('ly-inner');
  var track = document.getElementById('ly-track');
  var titleEl = document.getElementById('ly-title');
  var metaEl = document.getElementById('ly-meta');
  var qEl = document.getElementById('ly-quality');
  var lines = [];
  var curIdx = -1;

  function log(m) { if (N && N.log) N.log('i', 'lyrics ' + m); }

  function parseLrc(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var m = /^\[(\d+):(\d+)(?:[.:](\d+))?\](.*)$/.exec(line.trim());
      if (!m) return;
      var t = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (m[3] ? parseInt((m[3] + '00').slice(0, 2), 10) / 100 : 0);
      var txt = (m[4] || '').trim();
      if (txt) out.push({ t: t, text: txt });
    });
    return out;
  }

  function render(list) {
    lines = list && list.length ? list : [{ t: 0, text: '暂无歌词' }];
    inner.innerHTML = lines.map(function (l, i) { return '<div class="ly-line" data-i="' + i + '">' + esc(l.text) + '</div>'; }).join('');
    curIdx = -1;
  }

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  /** 按当前播放进度算当前行，并把该行滚到舞台垂直中心 */
  function follow() {
    if (!lines.length) return;
    var pos = A ? A.playerState().position : 0;
    var idx = 0;
    for (var i = 0; i < lines.length; i++) { if (lines[i].t <= pos) idx = i; else break; }
    var stageH = track ? track.getBoundingClientRect().height : 0;
    var nodes = inner.children;
    if (!nodes.length) return;

    if (idx !== curIdx) {
      curIdx = idx;
      Array.prototype.forEach.call(nodes, function (n, i) {
        n.classList.toggle('cur', i === idx);
        n.classList.toggle('near', Math.abs(i - idx) === 1 || Math.abs(i - idx) === 2);
      });
    }
    // 目标偏移：当前行 offsetTop + 行高/2 − 舞台高/2；只夹上限（首行允许留白居中，末尾不露空白）
    var node = nodes[idx];
    var lineH = node.offsetHeight || 56;
    var target = node.offsetTop + lineH / 2 - stageH / 2;
    var max = inner.offsetHeight - stageH;
    if (max < 0) max = 0;
    if (target > max) target = max;
    if (target < 0) target = 0;
    inner.style.transform = 'translateY(' + (-target).toFixed(1) + 'px)';
  }
  setInterval(follow, 200);

  // 头部：曲名/歌手/音质（与播放状态一致）
  function paintHead() {
    if (!A) return;
    var st = A.playerState();
    if (st.title) { titleEl.textContent = st.title; metaEl.textContent = st.artist || '—'; }
    if (qEl) qEl.textContent = st.degraded ? ('实际 ' + (st.qualityActual || '128k')) : ('无损 ' + (st.qualityActual || '320k'));
  }
  setInterval(paintHead, 500);

  function load() {
    var q = A ? A.queue()[A.currentIndex()] : null;
    if (!q || !N || !N.api) { render(null); return; }
    log('load lyrics id=' + q.id);
    N.api('/api/lyrics', { source: q.source || 'tx', id: q.id }).then(function (res) {
      var d = (res && res.data) || {};
      var lrc = d.lyric || d.lrc || '';
      var list = parseLrc(lrc);
      log('lines=' + list.length);
      render(list);
    }).catch(function (e) {
      log('lyrics fail code=' + (e && e.code) + ' → 占位');
      render([{ t: 0, text: '暂无歌词' }, { t: 3, text: '(该曲目暂未取到歌词)' }]);
    });
  }

  document.getElementById('ly-back').onclick = function () { location.href = 'player.html'; };
  window.onBack = function () { location.href = 'player.html'; return true; };
  if (F) {
    F.defineArea('ly:back', { axis: 'y', itemCount: 1, exitKeys: {} });
    F.setItems('ly:back', ['ly:back:0']);
    if (F.focusExact) F.focusExact('ly:back:0'); else F.focus('ly:back:0');
  }

  paintHead();
  load();
})();
