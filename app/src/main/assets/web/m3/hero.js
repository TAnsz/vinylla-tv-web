/**
 * M3 首页 hero · 多源轮播（新建文件；本轮 hero 改造的全部逻辑在这里）
 *
 * 数据：/api/home → data.heroes[]（≥1，每项 = 单曲对象 + sourceName + tag）优先；
 *      没有 heroes 就退回旧 data.hero 单张。
 * 稿：design/stitch-m3-v2/export/html/hero-carousel.html
 *  - 右下角圆点指示器（active = 24×8 #2ED3C6 胶囊，其余 8×8 半透明白点）+ 「1 / 5」计数
 *  - 左右 ‹ › 箭头（40px 圆形、30% 白底；不是焦点区成员，不抢 hero 焦点序）
 *  - 自动轮播 6000ms 一张；焦点停在 hero 上时暂停，离焦后重新计时
 *  - 焦点在 hero 上时 ←/→ 切 slide（捕获阶段拦，不调 VinyllaNav.move，不离开 hero）
 *  - OK/点击 hero 或「播放」→ 播当前 slide（queue = slides，cur = idx）并进 player.html
 *  - 去重：当前 slide 的歌若出现在下面某行，隐藏那张卡并把该 key 从焦点区移除（位置不换，点击映射不乱）
 *
 * 焦点：hero 仍是 m3:hero:0 单个 key（m3.js 的 wireFocus 不变）；本文件不新增任何可聚焦元素。
 * 轮播状态只此一份：slides / idx；圆点、计数、标题、封面都由它派生。
 */
(function () {
  'use strict';

  var F = window.VinyllaNav;
  var A = window.VinyllaApp;
  var N = window.Native;

  var AUTO_MS = 6000;        // 自动轮播间隔
  var TICK_MS = 500;         // 计时粒度（不用会重入的 setTimeout 嵌套）
  var HERO_KEY = 'm3:hero:0';
  var ANIM_CLASS = 'hero-anim';

  var section = document.querySelector('section[aria-label="Featured Album"]');
  if (!section) return;

  var img = document.getElementById('hero-img');
  var elTitle = document.getElementById('hero-title');
  var elArtist = document.getElementById('hero-artist');
  var elTag = document.getElementById('hero-tag');
  var elSource = document.getElementById('hero-source');
  var elCounter = document.getElementById('hero-counter');
  var elDots = document.getElementById('hero-dots');
  var elPlay = document.getElementById('hero-play');
  var arrowPrev = section.querySelector('.hero-arrow.prev');
  var arrowNext = section.querySelector('.hero-arrow.next');

  var slides = [];           // [{id, source, title, artist, album, duration, img, sourceName, tag, info}]
  var idx = 0;
  var rowsData = [];         // 最近一次 /api/home 的 rows（去重比对用）
  var timer = null;
  var nextAt = 0;
  var lastSwitchAt = 0;
  var lastReason = '';
  var mode = 'none';         // 'heroes' | 'hero' | 'none'

  function log(m) { if (N && N.log) { try { N.log('i', 'hero ' + m); } catch (e) {} } }

  function norm(h) {
    if (!h) return null;
    return {
      id: h.id, source: h.source || '',
      title: h.name || h.title || '',
      artist: h.singer || h.artist || '',
      album: h.albumName || h.album || '',
      duration: h.interval || h.duration || 0,
      img: h.img || h.cover || '',
      sourceName: h.sourceName || '',
      tag: h.tag || '',
      info: h                     // 原始 musicInfo：/api/song/url 要用
    };
  }

  // ---------------- 渲染 ----------------

  function paintCover(s) {
    if (!img) return;
    img.removeAttribute('data-local');
    img.removeAttribute('data-local-tried');
    var url = s.img && String(s.img).trim();
    img.style.display = '';
    img.style.background = '';
    if (url) {
      img.src = url;
    } else {
      var key = s.id || s.title || '';
      img.setAttribute('data-ph-key', String(key));
      img.src = (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(key) : 'img/ph-1.svg');
    }
  }

  function buildDots() {
    if (!elDots) return;
    elDots.innerHTML = '';
    for (var i = 0; i < slides.length; i++) {
      var d = document.createElement('span');
      d.className = 'hero-dot' + (i === idx ? ' on' : '');
      elDots.appendChild(d);
    }
  }

  function paintDots() {
    if (!elDots) return;
    var ds = elDots.children;
    for (var i = 0; i < ds.length; i++) {
      ds[i].className = 'hero-dot' + (i === idx ? ' on' : '');
    }
  }

  /* 指示器/箭头按实际张数走（离线 fallback 只有 1 张时不再摆"可切"的假象）：
     张数 <=1 → 计数 "1 / 1"，圆点与 ‹ › 隐藏；张数 >1 → "i / N" + N 个圆点 + 箭头显示 */
  function syncChrome() {
    var n = slides.length;
    var multi = n > 1;
    if (arrowPrev) arrowPrev.style.display = multi ? '' : 'none';
    if (arrowNext) arrowNext.style.display = multi ? '' : 'none';
    if (elDots) elDots.style.display = multi ? '' : 'none';
    if (elCounter) elCounter.textContent = (n ? (idx + 1) : 1) + ' / ' + (n || 1);
  }

  function replayAnim() {
    section.classList.remove(ANIM_CLASS);
    // 强制重排，让同一切换动画能再次触发
    void section.offsetWidth;
    section.classList.add(ANIM_CLASS);
  }

  function render(animate) {
    var s = slides[idx];
    if (!s) return;
    paintCover(s);
    if (elTitle) elTitle.textContent = s.title || '—';
    if (elArtist) {
      var line = [s.artist, s.album].filter(Boolean).join(' · ');
      elArtist.textContent = line || '—';
    }
    if (elTag) {
      elTag.textContent = s.tag || '本周精选 · 24-bit / 192kHz';
      elTag.style.display = '';
    }
    if (elSource) {
      if (s.sourceName) { elSource.textContent = s.sourceName; elSource.style.display = ''; }
      else { elSource.style.display = 'none'; }
    }
    paintDots();
    syncChrome();
    if (animate) replayAnim();
    dedupe();
  }

  // ---------------- 切换 ----------------

  function go(n, why) {
    if (!slides.length) return false;
    n = ((n % slides.length) + slides.length) % slides.length;
    if (n === idx && why !== 'force') return false;
    idx = n;
    lastSwitchAt = Date.now();
    lastReason = why || '';
    nextAt = Date.now() + AUTO_MS;      // 手动/自动切换都从此刻重新计时
    render(true);
    log((lastReason || 'go') + ' -> ' + idx + '/' + slides.length +
      ' id=' + (slides[idx] && slides[idx].id) + ' source=' + (slides[idx] && slides[idx].source));
    return true;
  }
  function next(why) { return go(idx + 1, why || 'next'); }
  function prev(why) { return go(idx - 1, why || 'prev'); }

  function heroFocused() {
    return !!(F && F.current && F.current() === HERO_KEY);
  }

  function startAuto() {
    if (timer) return;
    nextAt = Date.now() + AUTO_MS;
    timer = setInterval(function () {
      if (!slides.length || slides.length < 2) return;
      if (heroFocused()) {           // 焦点停在 hero 上：暂停自动切（每次把计时往后推）
        nextAt = Date.now() + AUTO_MS;
        return;
      }
      if (Date.now() >= nextAt) next('auto');
    }, TICK_MS);
  }

  // ---------------- 去重（当前 slide 同曲 → 行里那张卡隐藏 + 焦点区跳过） ----------------

  function sameSong(a, b) {
    if (!a || !b) return false;
    if (a.id != null && b.id != null && String(a.id) === String(b.id) &&
        String(a.source || '') === String(b.source || '')) return true;
    return !!(a.title && b.title && String(a.title) === String(b.title) &&
      String(a.artist || '') === String(b.artist || ''));
  }

  function rowSecs() {
    var all = document.querySelectorAll('#home-main > section');
    return Array.prototype.filter.call(all, function (s) {
      return s.getAttribute('aria-label') !== 'Featured Album';
    });
  }

  function revealDuplicates() {
    var hidden = document.querySelectorAll('[data-hero-dup]');
    for (var i = 0; i < hidden.length; i++) {
      hidden[i].style.display = '';
      hidden[i].removeAttribute('data-hero-dup');
    }
  }

  function syncRowAreas(curBefore) {
    if (!F || !F.setItems) return;
    var secs = rowSecs();
    for (var r = 0; r < secs.length; r++) {
      var cards = secs[r].querySelectorAll('article');
      var keys = [];
      for (var j = 0; j < cards.length; j++) {
        if (cards[j].style.display !== 'none' && cards[j].hasAttribute('data-focusable')) {
          keys.push('m3:row' + (r + 1) + ':' + j);
        }
      }
      if (keys.length) F.setItems('m3:row' + (r + 1), keys);
    }
    // 若刚才焦点正落在被隐藏的那张卡上 → 挪到同一行第一个可见卡（行内没可见卡就回 hero）
    if (curBefore && F.current && F.current() !== curBefore) {
      var m = /^m3:row(\d+):(\d+)$/.exec(curBefore);
      if (m) {
        var si = parseInt(m[1], 10) - 1;
        var sec = secs[si];
        var cards2 = sec ? sec.querySelectorAll('article') : [];
        var firstVisible = -1;
        for (var k = 0; k < cards2.length; k++) {
          if (cards2[k].style.display !== 'none') { firstVisible = k; break; }
        }
        if (firstVisible >= 0) F.focus('m3:row' + (si + 1) + ':' + firstVisible);
        else F.focus(HERO_KEY);
      }
    }
  }

  function dedupe() {
    var curBefore = (F && F.current) ? F.current() : null;
    revealDuplicates();
    var s = slides[idx];
    var hiddenKeys = [];
    if (s) {
      var secs = rowSecs();
      for (var r = 0; r < secs.length && r < rowsData.length; r++) {
        var items = (rowsData[r] && rowsData[r].items) || [];
        var cards = secs[r].querySelectorAll('article');
        for (var j = 0; j < cards.length && j < items.length; j++) {
          var card = cards[j];
          if (card.style.display === 'none') continue;      // 本来就没有数据（m3.js 已隐藏）
          if (sameSong(s, items[j])) {
            card.setAttribute('data-hero-dup', String(s.id != null ? s.id : s.title));
            card.style.display = 'none';
            hiddenKeys.push('m3:row' + (r + 1) + ':' + j);
          }
        }
      }
    }
    if (rowsData.length) syncRowAreas(curBefore);
    if (hiddenKeys.length) log('dedupe slide=' + idx + ' hidden=' + hiddenKeys.join(','));
    return hiddenKeys;
  }

  // ---------------- 播当前 slide ----------------

  function playCurrent() {
    var s = slides[idx];
    if (!s) { log('play skipped: no slide'); return false; }
    log('play current idx=' + idx + ' id=' + s.id + ' source=' + s.source + ' title=' + s.title);
    if (A && A.playIndex) A.playIndex(idx, slides.slice());
    else location.href = 'player.html';
    return true;
  }

  // ---------------- 入口：/api/home 数据 ----------------

  function onHomeData(d) {
    d = d || {};
    rowsData = d.rows || [];
    var list = [];
    mode = 'none';
    if (d.heroes && d.heroes.length) { list = d.heroes; mode = 'heroes'; }
    else if (d.hero) { list = [d.hero]; mode = 'hero'; }
    var ns = [];
    for (var i = 0; i < list.length; i++) {
      var n = norm(list[i]);
      if (n && (n.title || n.id)) ns.push(n);
    }
    if (!ns.length) { log('no hero data → keep design fixture'); return; }
    var same = ns.length === slides.length && ns.every(function (s, i) {
      return String(s.id) === String(slides[i].id) && String(s.source) === String(slides[i].source);
    });
    slides = ns;
    if (!same) idx = 0;                 // 数据变了回到第一张
    if (idx >= slides.length) idx = 0;
    buildDots();
    render(false);
    startAuto();
    log('data mode=' + mode + ' slides=' + slides.length + ' ids=' +
      slides.map(function (s) { return s.id; }).join(','));
  }

  // ---------------- 焦点在 hero 上时 ←/→ 切 slide（不离开 hero） ----------------

  document.addEventListener('keydown', function (e) {
    if (slides.length < 2 || !heroFocused()) return;   // 单张：交回导航，不做无意义的切
    var k = e.key, c = e.keyCode || e.which;
    if (k === 'ArrowLeft' || c === 37) {
      e.preventDefault(); e.stopImmediatePropagation();
      prev('key');
    } else if (k === 'ArrowRight' || c === 39) {
      e.preventDefault(); e.stopImmediatePropagation();
      next('key');
    }
  }, true);

  // 箭头（纯视觉提示 + 鼠标可点）：不抢焦点，点击不冒泡到 hero 的播放
  function onArrow(dir) {
    return function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (dir === 'prev') prev('arrow'); else next('arrow');
    };
  }
  if (arrowPrev) arrowPrev.addEventListener('click', onArrow('prev'));
  if (arrowNext) arrowNext.addEventListener('click', onArrow('next'));

  // 初始（还没拿到数据时）：按单张显示，避免设计稿里写死的「1 / 5」+ 5 点裸奔
  syncChrome();

  // ---------------- 自测钩子（不影响正常流程） ----------------
  window.M3Hero = {
    intervalMs: AUTO_MS,
    current: function () { return slides[idx] || null; },
    slides: function () { return slides.slice(); },
    index: function () { return idx; },
    mode: function () { return mode; },
    lastSwitchAt: function () { return lastSwitchAt; },
    lastReason: function () { return lastReason; },
    next: next,
    prev: prev,
    go: go,
    playCurrent: playCurrent,
    onHomeData: onHomeData,
    debug: function () {
      var dots = elDots ? elDots.children : [];
      var on = -1;
      for (var i = 0; i < dots.length; i++) if (dots[i].className.indexOf(' on') >= 0) on = i;
      var hidden = [];
      var hcards = document.querySelectorAll('[data-hero-dup]');
      for (var j = 0; j < hcards.length; j++) {
        var row = hcards[j].closest('section');
        var secs = rowSecs();
        hidden.push('row' + (secs.indexOf(row) + 1) + ':' + Array.prototype.indexOf.call(row.querySelectorAll('article'), hcards[j]));
      }
      return {
        mode: mode, slides: slides.length, idx: idx,
        title: elTitle ? elTitle.textContent.trim() : '',
        artist: elArtist ? elArtist.textContent.trim() : '',
        tag: elTag ? elTag.textContent.trim() : '',
        source: elSource ? elSource.textContent.trim() : '',
        counter: elCounter ? elCounter.textContent.trim() : '',
        dots: dots.length, dotOn: on,
        arrows: !!(arrowPrev && arrowPrev.style.display !== 'none'),
        dotsVisible: !!(elDots && elDots.style.display !== 'none'),
        autoMs: AUTO_MS, nextAt: nextAt, lastReason: lastReason,
        heroKey: (F && F.current) ? F.current() : null,
        hidden: hidden,
        rowCounts: Array.prototype.map.call(rowSecs(), function (s) {
          var cs = s.querySelectorAll('article');
          var vis = 0;
          for (var k = 0; k < cs.length; k++) if (cs[k].style.display !== 'none') vis++;
          return vis;
        })
      };
    }
  };
})();
