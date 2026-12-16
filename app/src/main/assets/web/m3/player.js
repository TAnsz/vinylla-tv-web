/* M3 正在播放页（Stitch 全屏稿 + 队列常显稿 + 新内嵌歌词稿）：
   两态：队列面板展开(#player-app.open) / 收起；控件：♥ 收藏 / 进度条 / 上一首·播放·下一首 / 播放模式·音质·队列 / 内嵌歌词条。
   播放链路全部走壳 Media3（Native.playItem 等）；页面不创建 HTML5 audio。
   焦点区（自上而下）：py:heart → py:progress-track → py:main(3) → py:aux(3) → py:lyrics；面板展开时加 py:panel。 */
(function () {
  'use strict';
  var __bootT = (window.performance && performance.now) ? performance.now() : 0;
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;

  var appEl = document.getElementById('player-app');
  var cover = document.getElementById('album-cover');
  var badge = document.getElementById('quality-badge');
  var titleEl = document.getElementById('track-title');
  var metaEl = document.getElementById('track-meta');
  var fill = document.getElementById('progress-fill');
  var curEl = document.getElementById('time-elapsed');
  var durEl = document.getElementById('time-total');
  var eqEl = document.getElementById('eq');
  var favBtn = document.getElementById('heart');
  var favIcon = document.getElementById('fav-icon');
  var favLabel = document.getElementById('fav-label');
  var qlist = document.getElementById('qlist');
  var qcount = document.getElementById('q-count');
  var qempty = document.getElementById('q-empty');
  var btnCollapse = document.getElementById('btn-collapse');
  var modeBtn = document.getElementById('mode-btn');
  var modeIcon = document.getElementById('mode-icon');
  var modeText = document.getElementById('mode-text');
  var inlineLyrics = document.getElementById('inline-lyrics');
  var lyricLines = document.getElementById('lyric-lines');
  var lyricsFull = document.getElementById('lyrics-full');

  var queueOpen = true;
  try { queueOpen = localStorage.getItem('vinylla:queueOpen') !== '0'; } catch (e) {}
  var renderedLen = -1;
  var lastPaint = {};
  var lyr = { id: '', lines: [], times: [], active: -2, rendering: '' };

  function log(m) { if (N && N.log) N.log('i', 'player ' + m); }
  function fmt(sec) { sec = Math.max(0, Math.round(sec || 0)); return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0'); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function ph(id) { return (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(id) : 'img/ph-1.svg'); }
  function setText(el, key, val) { if (!el) return; if (lastPaint[key] !== val) { lastPaint[key] = val; el.textContent = val; } }

  // ---------------- 内嵌歌词（LRC） ----------------
  function parseLrc(raw) {
    var out = { lines: [], times: [] };
    if (!raw) return out;
    var rows = String(raw).split(/\r?\n/), arr = [];
    rows.forEach(function (row) {
      var times = [], m, re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
      while ((m = re.exec(row)) !== null) {
        var ms = 0;
        if (m[3] != null) ms = parseInt((m[3] + '00').slice(0, 3), 10);
        times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + ms / 1000);
      }
      var text = row.replace(/\[[^\]]*\]/g, '').trim();
      if (text && times.length) times.forEach(function (t) { arr.push({ t: t, s: text }); });
    });
    arr.sort(function (a, b) { return a.t - b.t; });
    arr.forEach(function (x) { out.times.push(x.t); out.lines.push(x.s); });
    return out;
  }
  function renderNoLyric(text) {
    if (!lyricLines) return;
    var key = 'none:' + text;
    if (lyr.rendering === key) return;
    lyr.rendering = key;
    lyricLines.innerHTML = '<p class="ly-none">' + esc(text) + '</p>';
  }
  function paintLyrics(pos) {
    if (!lyricLines) return;
    if (!lyr.lines.length) return;
    var active = -1;
    for (var i = 0; i < lyr.times.length; i++) { if (lyr.times[i] <= pos + 0.15) active = i; else break; }
    var n = 4, start = active >= 0 ? Math.max(0, active - 1) : 0;
    if (start + n > lyr.lines.length) start = Math.max(0, lyr.lines.length - n);
    var key = lyr.id + '|' + start + '|' + active;
    if (lyr.rendering === key) return;
    lyr.rendering = key;
    var html = '';
    for (var j = start; j < Math.min(lyr.lines.length, start + n); j++) {
      html += '<p class="' + (j === active ? 'on' : '') + '">' + esc(lyr.lines[j]) + '</p>';
    }
    lyricLines.innerHTML = html;
  }
  function loadLyrics(song) {
    if (!song || !song.id || lyr.id === String(song.id)) return;
    lyr.id = String(song.id); lyr.lines = []; lyr.times = []; lyr.active = -2; lyr.rendering = '';
    if (lyricLines) lyricLines.innerHTML = '<p class="ly-none">正在加载歌词…</p>';
    if (!N || !N.api) { renderNoLyric('暂无歌词'); return; }
    N.api('/api/lyrics', { source: song.source || 'tx', id: song.id }).then(function (res) {
      if (lyr.id !== String(song.id)) return;
      var d = (res && res.data) || {};
      var raw = d.lyric || d.lrc || d.lyrics || (typeof d === 'string' ? d : '');
      var parsed = parseLrc(raw);
      lyr.lines = parsed.lines; lyr.times = parsed.times; lyr.rendering = '';
      if (!lyr.lines.length) renderNoLyric('暂无歌词');
      else paintLyrics((A && A.playerState().position) || 0);
    }).catch(function (e) {
      if (lyr.id === String(song.id)) { log('lyrics fail code=' + (e && e.code)); renderNoLyric('暂无歌词'); }
    });
  }

  var MODE = {
    order: ['format_list_numbered', '顺序播放'],
    all: ['repeat', '列表循环'],
    one: ['repeat_one', '单曲循环'],
    shuffle: ['shuffle', '随机播放']
  };

  function paint() {
    if (!A) return;
    var list = A.queue();
    var q = list[A.currentIndex()];
    var st = A.playerState();
    if (st.title) {
      setText(titleEl, 'title', st.title);
      setText(metaEl, 'meta', (st.artist || '') + (st.album ? ' · ' + st.album : '') + (st.pending ? ' · 正在取址…' : ''));
    }
    if (badge) {
      var badgeText = st.degraded ? ('实际 ' + (st.qualityActual || '128k')) : (st.qualityActual ? '无损 ' + st.qualityActual : '无损 320k');
      var badgeColor = st.degraded ? '#ba1a1a' : '';
      if (lastPaint.badge !== badgeText + '|' + badgeColor) {
        lastPaint.badge = badgeText + '|' + badgeColor;
        badge.textContent = badgeText;
        badge.style.color = badgeColor;
      }
    }
    var w = (st.duration ? Math.min(100, 100 * (st.position || 0) / st.duration) : 0) + '%';
    if (fill && lastPaint.w !== w) { lastPaint.w = w; fill.style.width = w; }
    var ctText = fmt(st.position), durText = fmt(st.duration || 0);
    if (curEl && lastPaint.cur !== ctText) { lastPaint.cur = ctText; curEl.textContent = ctText; }
    if (durEl && lastPaint.dur !== durText) { lastPaint.dur = durText; durEl.textContent = durText; }
    if (q && cover) {
      var imgSrc = q.img || ph(q.id);
      if (lastPaint.cover !== imgSrc) {
        lastPaint.cover = imgSrc;
        cover.setAttribute('data-local', 'img/hero.jpg');
        if (cover.getAttribute('src') !== imgSrc) { cover.removeAttribute('data-local-tried'); cover.src = imgSrc; }
      }
    }
    if (eqEl) eqEl.classList.toggle('on', !!st.playing);
    if (favBtn) {
      var isFav = !!(window.VinyllaFav && q && q.id && window.VinyllaFav.has(q.id));
      var favKey = (q && q.id || '') + '|' + isFav;
      if (lastPaint.fav !== favKey) {
        lastPaint.fav = favKey;
        favBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
        favBtn.style.color = isFav ? '#5B6BFF' : '';
        if (favIcon) favIcon.style.fontVariationSettings = isFav ? "'FILL' 1" : "'FILL' 0";
        if (favLabel) favLabel.textContent = isFav ? '已收藏' : '收藏';
      }
    }
    var glyph = document.querySelector('[data-ctl="toggle"]');
    if (glyph) {
      var glyphText = st.playing ? 'pause' : 'play_arrow';
      if (lastPaint.glyph !== glyphText) {
        lastPaint.glyph = glyphText;
        var ic = glyph.querySelector('.material-symbols-outlined');
        if (ic) ic.textContent = glyphText;
      }
    }
    var pf = (A.prefs && A.prefs()) || { mode: 'order' };
    var md = MODE[pf.mode] || MODE.order;
    if (modeIcon && lastPaint.modeIcon !== md[0]) { lastPaint.modeIcon = md[0]; modeIcon.textContent = md[0]; }
    if (modeText && lastPaint.modeText !== md[1]) { lastPaint.modeText = md[1]; modeText.textContent = md[1]; }
    loadLyrics(q);
    paintLyrics(st.position || 0);
    syncQueue();
  }
  setInterval(paint, 300);

  // ---------------- 控制键 ----------------
  var ctls = Array.prototype.slice.call(document.querySelectorAll('[data-ctl]'));
  function byLabel(txt) {
    return Array.prototype.slice.call(document.querySelectorAll('main button[aria-label]'))
      .filter(function (b) { return b.getAttribute('aria-label').indexOf(txt) >= 0; })[0];
  }
  var toggle = byLabel('暂停') || byLabel('播放') || byLabel('播放或暂停');
  var prev = byLabel('上一首');
  var next = byLabel('下一首');
  ctls.forEach(function (b) { b.setAttribute('data-focusable', ''); b.setAttribute('tabindex', '-1'); });
  if (toggle) toggle.onclick = function () { if (A) A.togglePlay(); };
  if (prev) prev.onclick = function () { if (A && A.prevTrack) A.prevTrack(); };
  if (next) next.onclick = function () { if (A && A.nextTrack) A.nextTrack(); };
  if (modeBtn) modeBtn.onclick = function () { if (A && A.cycleMode) { var m = A.cycleMode(); log('mode ' + m); paint(); } };

  // 次级 pill：音质 / 队列（播放模式已移到模式 pill）
  var acts = Array.prototype.slice.call(document.querySelectorAll('#aux [data-act]'));
  acts.forEach(function (b) { b.setAttribute('data-focusable', ''); b.setAttribute('tabindex', '-1'); });
  function actBy(name) { return acts.filter(function (b) { return b.getAttribute('data-act') === name; })[0]; }
  var aQuality = actBy('quality'), aQueue = actBy('queue');
  var auxBtns = [modeBtn].concat(acts).filter(Boolean);
  if (aQuality) aQuality.onclick = function () {
    if (!A || !A.qualityOptions) return;
    var opts = A.qualityOptions();
    var curQ = (A.prefs && A.prefs().quality) || '320k';
    var idx = opts.indexOf(curQ);
    var nextQ = opts[(idx + 1) % opts.length];
    log('quality pill options=' + opts.join('/') + ' ' + curQ + ' -> ' + nextQ);
    A.setQuality(nextQ);
    paint();
  };

  // 收藏心跳（player 页唯一入口）
  if (favBtn) {
    favBtn.setAttribute('data-focusable', '');
    favBtn.setAttribute('tabindex', '-1');
    favBtn.setAttribute('data-nav-key', 'py:heart:0');
    favBtn.onclick = function () {
      var cq = A.queue()[A.currentIndex()];
      if (!cq || !cq.id || !window.VinyllaFav) { log('fav 无当前曲目，忽略'); return; }
      var now = window.VinyllaFav.toggle(cq);
      log('fav ' + (now ? 'add' : 'remove') + ' id=' + cq.id + ' count=' + window.VinyllaFav.count());
      paint();
    };
  }

  // 内嵌歌词 = 全屏歌词入口
  if (inlineLyrics) {
    inlineLyrics.setAttribute('data-focusable', '');
    inlineLyrics.setAttribute('tabindex', '-1');
    inlineLyrics.setAttribute('data-nav-key', 'py:lyrics:0');
    inlineLyrics.onclick = function () { log('inline lyrics -> fullscreen'); location.href = 'lyrics.html'; };
  }
  if (lyricsFull) lyricsFull.onclick = function (e) { if (e && e.stopPropagation) e.stopPropagation(); location.href = 'lyrics.html'; };

  // 进度条点击跳转（真实 seek）
  var track = document.getElementById('progress-track');
  if (track) {
    track.setAttribute('data-focusable', '');
    track.setAttribute('data-nav-key', 'py:progress-track:0');
  }
  if (track && A) track.onclick = function (e) {
    if (!e || typeof e.clientX !== 'number' || !isFinite(e.clientX)) return;
    var r = track.getBoundingClientRect();
    var st = A.playerState();
    var ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    A.seek(Math.round((st.duration || 0) * ratio));
  };

  // ---------------- 队列面板（常显 / 收起） ----------------
  // 事件委托：行 DOM 是分片插进来的，不给 500+ 行各绑一个闭包（点击路径更轻）
  if (qlist) {
    qlist.addEventListener('click', function (e) {
      var row = e.target && e.target.closest ? e.target.closest('.qrow') : null;
      if (!row) return;
      var i = parseInt(row.getAttribute('data-i'), 10);
      if (!(i >= 0)) return;
      var it = A && A.queue()[i];
      log('panel play row ' + i + ' id=' + (it && it.id));
      if (A) A.playIndex(i);
      paint();
    });
  }
  var queueRenderJob = 0;
  function qRowHtml(it, i, curIdx) {
    return '<div class="qrow' + (i === curIdx ? ' cur' : '') + '" data-focusable tabindex="-1" data-i="' + i + '" data-nav-key="py:panel:' + (i + 1) + '">' +
      '<img class="qcover" src="' + esc(it.img || ph(it.id)) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
      '<div class="qmeta"><div class="qt">' + esc(it.title || '') + '</div><div class="qa">' + esc(it.artist || '') + '</div></div>' +
      '<div class="qb" aria-hidden="true"><span></span><span></span><span></span></div>' +
      '<span class="qd">' + fmt(it.duration || 0) + '</span></div>';
  }
  function appendQueueRows(list, from, to, curIdx) {
    var html = '';
    for (var i = from; i < to; i++) html += qRowHtml(list[i], i, curIdx);
    qlist.insertAdjacentHTML('beforeend', html);
  }
  function renderQueue() {
    if (!A) return;
    var list = A.queue();
    var curIdx = A.currentIndex();
    renderedLen = list.length;
    qcount.textContent = list.length + ' 首';
    qempty.style.display = list.length ? 'none' : 'flex';
    var job = ++queueRenderJob;
    qlist.innerHTML = '';
    // 首块同步（一屏的量）保证首帧可用；大歌单（如 529 首）其余行分片补，
    // 不把整列 DOM 建在进播放页/切歌的同一帧里（529 行实测约 +150ms）。
    var first = Math.min(list.length, 30);
    appendQueueRows(list, 0, first, curIdx);
    if (list.length <= first) return;
    var pos = first;
    (function more() {
      if (job !== queueRenderJob) return;
      var end = Math.min(list.length, pos + 90);
      appendQueueRows(list, pos, end, curIdx);
      pos = end;
      if (pos < list.length) setTimeout(more, 0);
      else log('queue rows chunked n=' + list.length);
    })();
  }

  function syncQueue() {
    if (!queueOpen || !A) return;
    var list = A.queue();
    if (list.length !== renderedLen) {
      var keepKey = F ? F.current() : null;
      renderQueue();
      if (F) setPanelArea();
      if (F && keepKey && keepKey.indexOf('py:panel:') === 0) {
        var keepIdx = parseInt(keepKey.split(':')[2], 10);
        if (isFinite(keepIdx) && keepIdx >= 0 && keepIdx <= list.length) forceFocus(keepKey);
        else forceFocus('py:aux:2');
      }
      return;
    }
    var rows = qlist.querySelectorAll('.qrow');
    var curIdx = A.currentIndex();
    Array.prototype.forEach.call(rows, function (r, i) { r.classList.toggle('cur', i === curIdx); });
  }

  function setAuxArea() {
    if (!F) return;
    var exit = queueOpen ? { up: 'py:main', down: 'py:lyrics', right: 'py:panel', left: 'py:main' } : { up: 'py:main', down: 'py:lyrics', left: 'py:main' };
    F.defineArea('py:aux', { axis: 'x', itemCount: auxBtns.length, exitKeys: exit });
    F.setItems('py:aux', auxBtns.map(function (_, i) { return 'py:aux:' + i; }));
  }

  function setPanelArea() {
    if (!F) return;
    var list = A ? A.queue() : [];
    if (queueOpen) {
      F.defineArea('py:panel', { axis: 'y', itemCount: list.length + 1, exitKeys: { left: 'py:aux' } });
      F.setItems('py:panel', ['py:panel:0'].concat(list.map(function (_, i) { return 'py:panel:' + (i + 1); })));
    } else {
      F.defineArea('py:panel', { axis: 'y', itemCount: 0, exitKeys: { left: 'py:aux' } });
      F.setItems('py:panel', []);
    }
  }

  function applyLayout() {
    if (appEl) appEl.classList.toggle('open', !!queueOpen);
    if (queueOpen) renderQueue();
    setAuxArea();
    setPanelArea();
  }

  /** 同一 key 不会被 setFocus 重打 data-focused（例如重渲染后 DOM 换了）→ 先挪走再回来 */
  function forceFocus(key) {
    if (!F) return;
    if (F.current() === key) {
      var alt = key === 'py:main:0' ? 'py:main:1' : (key === 'py:main:1' ? 'py:main:0' : 'py:main:0');
      F.focus(alt);
    }
    F.focus(key);
    if (F.current() !== key) F.focus(key);
  }

  function openPanel(fromPill) {
    queueOpen = true;
    try { localStorage.setItem('vinylla:queueOpen', '1'); } catch (e) {}
    applyLayout();
    if (F && fromPill) {
      var list = A ? A.queue() : [];
      var idx = list.length ? (Math.max(0, A.currentIndex()) + 1) : 0;
      forceFocus('py:panel:' + idx);
    }
    log('panel open rows=' + (A ? A.queue().length : 0));
  }

  function closePanel() {
    queueOpen = false;
    try { localStorage.setItem('vinylla:queueOpen', '0'); } catch (e) {}
    applyLayout();
    if (F) forceFocus('py:aux:2');
    log('panel closed');
  }

  if (aQueue) aQueue.onclick = function () { log('queue pill -> ' + (queueOpen ? 'close' : 'open')); if (queueOpen) closePanel(); else openPanel(true); };
  window.onMenuKey = function () { log('menu key -> toggle panel'); if (queueOpen) closePanel(); else openPanel(true); };
  window.onLongOk = function (key) {
    if (key && key.indexOf('py:panel:') === 0) {
      var li = parseInt(key.split(':')[2], 10) - 1;
      var it = A && A.queue()[li];
      if (it && window.VinyllaFav) {
        var now = window.VinyllaFav.toggle(it);
        log('longOK fav ' + (now ? 'add' : 'remove') + ' row=' + li + ' id=' + it.id + ' count=' + window.VinyllaFav.count());
        paint();
      }
      return;
    }
    log('longOK ' + key);
  };
  window.onFocusKey = function (key, dir) {
    // 竖向主线：收藏 ↔ 进度条 ↔ 播放键 ↔ 歌词（编辑 pill 通过播放键右/左进入）
    if (key === 'py:progress-track:0' && dir === 'down') { F.focus('py:main:1'); return true; }
    if (key === 'py:progress-track:0' && dir === 'up') { F.focus('py:heart:0'); return true; }
    if (key === 'py:main:1' && dir === 'down') { F.focus('py:lyrics:0'); return true; }
    if (key === 'py:main:1' && dir === 'up') { F.focus('py:progress-track:0'); return true; }
    if (key === 'py:lyrics:0' && dir === 'up') { F.focus('py:main:1'); return true; }
    if (key === 'py:progress-track:0' && (dir === 'left' || dir === 'right')) {
      if (!A) return true;
      var st = A.playerState();
      var target = Math.max(0, Math.min(st.duration || 0, (st.position || 0) + (dir === 'left' ? -5 : 5)));
      A.seek(target);
      paint();
      log('seek key ' + dir + ' -> ' + target);
      return true;
    }
    return false;
  };
  if (btnCollapse) btnCollapse.onclick = function () { log('collapse btn'); closePanel(); };

  // ---- 焦点（自上而下：收藏 → 进度条 → 播放控制 → 次级 pill → 内嵌歌词；面板展开时右侧加面板） ----
  if (F) {
    F.defineArea('py:main', { axis: 'x', itemCount: 3, exitKeys: { up: 'py:progress-track', down: 'py:aux', right: 'py:aux' } });
    F.setItems('py:main', ['py:main:0', 'py:main:1', 'py:main:2']);
    if (track) {
      F.defineArea('py:progress-track', { axis: 'x', itemCount: 1, exitKeys: { up: 'py:heart', down: 'py:main' } });
      F.setItems('py:progress-track', ['py:progress-track:0']);
    }
    if (favBtn) {
      F.defineArea('py:heart', { axis: 'x', itemCount: 1, exitKeys: { down: 'py:progress-track' } });
      F.setItems('py:heart', ['py:heart:0']);
    }
    if (inlineLyrics) {
      F.defineArea('py:lyrics', { axis: 'y', itemCount: 1, exitKeys: { up: 'py:aux', left: 'py:aux' } });
      F.setItems('py:lyrics', ['py:lyrics:0']);
    }
    var __tl = (window.performance && performance.now) ? performance.now() : 0;
    applyLayout();
    if (__tl) log('init layout ms=' + (performance.now() - __tl).toFixed(1));
    if (F.focusExact) F.focusExact('py:main:1'); else forceFocus('py:main:1');
  } else {
    applyLayout();
  }

  paint();
  if (__bootT) log('init total ms=' + (performance.now() - __bootT).toFixed(1));
  // 切歌/暂停即时重画（不等 300ms 轮询）：标题/封面/进度/「正在取址…」同帧切换
  window.addEventListener('vinylla:track', function () { paint(); });
  window.onBack = function () { location.href = 'home.html'; return true; };
  log('ready open=' + queueOpen);
})();
