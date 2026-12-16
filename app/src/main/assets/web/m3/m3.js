/**
 * M3 首页接线（设计稿 assets/web/m3/home.html 原样落地，只在运行时挂焦点/数据/播放，
 * 不改设计数值、不重画）。舞台 scale(0.5) 已在 home.html 里，物理 1:1。
 *
 * 区域：rail(5, y) / hero(1) / row1..N(4, x) / bottom(3, x)
 * 数据：/api/home 返回几行就显示几行（顺序/标题跟 row.name）；缺封面的行用
 *       /api/song/pic?source=<platform>&ids=... 批量补图（≤20/次），仍无图则用「暂无封面」色块。
 */
(function () {
  'use strict';
  var F = window.VinyllaNav;
  var N = window.Native;
  var A = window.VinyllaApp;

  // M3 是单页播放壳，禁止 app.js 在播放时跳到旧的 player.html
  window.__VINYLLA_NO_NAV = true;

  var rail = document.querySelector('aside nav');
  var hero = document.querySelector('section[aria-label="Featured Album"]');
  var homeMain = document.getElementById('home-main');
  var sec1 = document.querySelector('section[aria-label="热门单曲"]');
  var sec2 = document.querySelector('section[aria-label="推荐歌单"]');
  var rowSections = [sec1, sec2].filter(Boolean);
  var footer = document.querySelector('footer');

  var elImg = document.getElementById('hero-img');
  var elTitle = document.getElementById('hero-title');
  var elArtist = document.getElementById('hero-artist');
  var heroPlay = document.getElementById('hero-play');
  var nowImg = document.getElementById('now-img');
  var nowTitle = document.getElementById('now-title');
  var nowArtist = document.getElementById('now-artist');
  var nowCur = document.getElementById('now-cur');
  var nowDur = document.getElementById('now-dur');
  var nowBar = document.getElementById('now-bar');
  var btnPrev = document.getElementById('btn-prev');
  var btnPlay = document.getElementById('btn-play');
  var btnNext = document.getElementById('btn-next');

  var queue = [];     // 当前点的那一行（真数据时是 rows[n].items）
  var rowOf = {};     // 区域 → 该行 items

  function log(m) { if (N && N.log) N.log('i', 'm3 ' + m); }
  function ph(id) { return (window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage(id) : 'img/ph-1.svg'); }
  var CACHE_KEY = 'vinylla:cache:home', CACHE_TTL = 60000;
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
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function hasImg(it) { return !!(it && it.img && String(it.img).trim()); }
  function imgCount(row) { return ((row && row.items) || []).filter(hasImg).length; }
  function imgScore(row) { var items = (row && row.items) || []; return items.length ? imgCount(row) / items.length : 0; }

  function mark(el, key) {
    if (!el) return;
    el.setAttribute('data-focusable', '');
    el.setAttribute('tabindex', '-1');
    el.setAttribute('data-nav-key', key);
  }

  function rowEls() { return rowSections.map(function (s) { return s && s.children[1]; }).filter(Boolean); }
  function cards(row) { return row ? Array.prototype.slice.call(row.querySelectorAll('article')) : []; }
  function railItems() { return rail ? Array.prototype.slice.call(rail.querySelectorAll('a')) : []; }

  /** 第二行模板只有图片卡片：补上和第一行一致的标题/歌手文本区（2 行标题 + 1 行艺人） */
  function ensureCardText(card) {
    if (!card || card.querySelector('h4')) return;
    var box = document.createElement('div');
    box.className = 'flex flex-col gap-1';
    box.innerHTML = '<h4 class="font-label-lg text-label-lg text-on-surface line-clamp-2"></h4>' +
      '<p class="font-label-sm text-label-sm text-on-surface-variant truncate"></p>';
    card.appendChild(box);
  }

  /** 按需把第 i 行（0 基）的 section DOM 建出来：克隆第一行的 section + 4 张卡，清空旧内容 */
  function ensureRowSection(i) {
    while (rowSections.length <= i) {
      var tmpl = rowSections[0];
      if (!tmpl) break;
      var clone = tmpl.cloneNode(true);
      var n = rowSections.length + 1;
      clone.setAttribute('aria-label', '榜单' + n);
      clone.removeAttribute('data-row-id');
      var h3 = clone.querySelector('h3');
      if (h3) h3.textContent = '榜单' + n;
      var rowEl = clone.children[1];
      if (rowEl) {
        rowEl.id = 'row' + n;
        Array.prototype.forEach.call(rowEl.querySelectorAll('article'), function (c) {
          c.removeAttribute('data-focusable');
          c.removeAttribute('tabindex');
          c.removeAttribute('data-nav-key');
          c.removeAttribute('data-focused');
          c.style.display = '';
          var img = c.querySelector('img');
          if (img) {
            img.removeAttribute('src');
            img.removeAttribute('data-local');
            img.removeAttribute('data-local-tried');
            img.removeAttribute('data-fallback');
            img.style.display = '';
            img.style.background = '';
          }
          var h4 = c.querySelector('h4'); if (h4) h4.textContent = '';
          var p = c.querySelector('p'); if (p) p.textContent = '';
        });
      }
      if (homeMain) homeMain.appendChild(clone);
      rowSections.push(clone);
    }
    return rowSections[i];
  }

  // ---------------- 焦点 ----------------

  function wireFocus() {
    if (rail) rail.id = 'rail';
    if (hero) hero.id = 'hero';
    var rows = rowEls();
    rows.forEach(function (r, i) { r.id = 'row' + (i + 1); });
    if (footer) footer.id = 'bottom';

    var rk = railItems().map(function (a, i) { mark(a, 'm3:rail:' + i); return 'm3:rail:' + i; });
    if (hero) mark(hero, 'm3:hero:0');
    var rowKeysList = rows.map(function (r, i) {
      return cards(r).map(function (c, j) {
        var k = 'm3:row' + (i + 1) + ':' + j;
        mark(c, k);
        return k;
      });
    });
    var bk = [];
    [btnPrev, btnPlay, btnNext].forEach(function (b, i) { mark(b, 'm3:bottom:' + i); bk.push('m3:bottom:' + i); });

    F.defineArea('m3:rail', { axis: 'y', itemCount: rk.length, exitKeys: { right: 'm3:hero', left: 'm3:hero' } });
    F.setItems('m3:rail', rk);
    F.defineArea('m3:hero', { axis: 'y', itemCount: 1, exitKeys: { left: 'm3:rail', down: 'm3:row1' } });
    F.setItems('m3:hero', ['m3:hero:0']);
    rowKeysList.forEach(function (keys, i) {
      var n = i + 1;
      var exit = {
        left: 'm3:rail',
        up: i === 0 ? 'm3:hero' : 'm3:row' + i,
        down: i === rowKeysList.length - 1 ? 'm3:bottom' : 'm3:row' + (n + 1)
      };
      F.defineArea('m3:row' + n, { axis: 'x', itemCount: keys.length, exitKeys: exit });
      F.setItems('m3:row' + n, keys);
    });
    if (rowKeysList.length) {
      F.defineArea('m3:bottom', { axis: 'x', itemCount: bk.length, exitKeys: { up: 'm3:row' + rowKeysList.length, left: 'm3:rail' } });
      F.setItems('m3:bottom', bk);
    }

    // 数据异步回来后 re-wire：当前焦点还在页面上就保留（重新打属性，DOM 可能换过）
    var curKey = F.current();
    if (curKey) {
      var curEl = document.querySelector('[data-nav-key="' + curKey + '"]');
      if (curEl) { curEl.setAttribute('data-focused', 'true'); return; }
    }
    var want = null;
    try { want = sessionStorage.getItem('vinylla:homeFocus'); sessionStorage.removeItem('vinylla:homeFocus'); } catch (e) {}
    if (want && F.focus(want)) { /* 设置页完成 → 焦点落 hero */ }
    else if (F.focusExact) F.focusExact('m3:row1:0');   // 稳定落点：不吃旧记忆；rail 切页的 landing 优先
    else F.focus('m3:row1:0');
  }


  // ---------------- 数据 ----------------

  /** 封面：有图才设 src；失败由 native-bridge 全局兜底铺渐变。**不回落设计稿本地占位图**（不假装有封面）。 */
  function setCover(imgEl, url, key) {
    if (!imgEl) return;
    imgEl.removeAttribute('data-local');
    imgEl.removeAttribute('data-local-tried');
    if (url && String(url).trim()) {
      imgEl.style.display = '';
      imgEl.style.background = '';
      imgEl.src = url;
    } else {
      imgEl.style.display = '';
      imgEl.style.background = '';
      imgEl.setAttribute('data-ph-key', String(key || ''));
      imgEl.src = ph(key || '');
    }
  }

  /** 无封面项：img 隐藏，卡片里显示纯色块 +「暂无封面」+ 歌名（不拿本地图冒充） */
  function setPlaceholder(card, img, it) {
    // 无图默认给自制占位封面（按歌曲 id 稳定），歌名/歌手文字仍由下方文本区显示
    var key = (it && (it.id || it.name || it.title)) || '';
    if (img) {
      img.style.display = '';
      img.style.background = '';
      img.setAttribute('data-ph-key', String(key));
      img.removeAttribute('data-local');
      img.src = ph(key);
    }
  }

  function clearPlaceholder(card) {
    var ph = card.querySelector('.cover-empty');
    if (ph && ph.parentNode) ph.parentNode.removeChild(ph);
  }

  function fillCard(card, it) {
    if (!card) return;
    ensureCardText(card);
    var img = card.querySelector('img');
    var h4 = card.querySelector('h4');
    var p = card.querySelector('p');
    if (hasImg(it)) { clearPlaceholder(card); setCover(img, it.img, it.id || it.title); }
    else setPlaceholder(card, img, it);
    if (h4) h4.textContent = it.name || it.title || '未命名';
    if (p) p.textContent = it.singer || it.artist || '';
  }

  function normalize(it) {
    return {
      id: it.id, source: it.source,
      title: it.name || it.title || '',
      artist: it.singer || it.artist || '',
      album: it.albumName || it.album || '',
      duration: it.interval || it.duration || 0,
      img: it.img || it.cover || '',
      info: it            // 原始 musicInfo：取址（/api/song/url 的 info 参数）要用，不能只剩 id
    };
  }

  /** 缺封面行：POST 不了 GET /api/song/pic?source=&ids=（≤20/次）批量补；补不到保留占位 */
  function fillRowPics(row, items, idx) {
    if (!N || !N.api) return;
    var missing = items.filter(function (it) { return !hasImg(it); });
    if (!missing.length) return;
    var ids = missing.slice(0, 20).map(function (it) { return it.id; }).filter(Boolean);
    if (!ids.length) return;
    var source = (row && row.id && String(row.id).split('-')[0]) || (missing[0] && missing[0].source) || '';
    if (!source) return;
    log('pic fetch source=' + source + ' missing=' + missing.length);
    N.api('/api/song/pic', { source: source, ids: ids.join(',') }).then(function (res) {
      var map = (res && res.data) || {};
      var got = 0;
      missing.forEach(function (it) {
        var u = map[it.id] || map[String(it.id)];
        if (u && /^https?:/.test(String(u))) {
          it.img = u;
          if (it.info) it.info.img = u;
          got++;
        }
      });
      if (!got) { log('pic source=' + source + ' 返回 0 张 → 保留暂无封面'); return; }
      var sec = rowSections[idx];
      var cs = sec ? cards(sec.children[1]) : [];
      cs.forEach(function (c, i) { if (items[i] && hasImg(items[i])) fillCard(c, items[i]); });
      log('pic source=' + source + ' 补到 ' + got + '/' + missing.length);
    }).catch(function (e) {
      log('pic fail source=' + source + ' code=' + (e && e.code));
    });
  }

  function applyHome(d) {
    var h = (d && d.hero) || null;
    if (h) {
      setCover(elImg, h.img, h.id || h.name);
      if (elTitle) elTitle.textContent = h.name || h.title || '—';
      if (elArtist) elArtist.textContent = [h.singer || h.artist, h.albumName].filter(Boolean).join(' · ');
    }
    var rows = (d && d.rows) || [];
    rows.forEach(function (r) {
      var n = (r.items || []).length;
      log('home cand row=' + r.id + ' name=' + r.name + ' img=' + imgCount(r) + '/' + n + ' score=' + imgScore(r).toFixed(2));
    });
    if (!rows.length) { log('home rows empty → 保持本地 fixture'); return; }

    // 接口返回几行就显示几行（顺序、区块标题都跟 row.name）
    rows.forEach(function (row, idx) {
      var sec = ensureRowSection(idx);
      if (!sec) return;
      sec.style.display = '';
      var h3 = sec.querySelector('h3');
      if (h3 && row.name) h3.textContent = row.name;
      if (row.name) sec.setAttribute('aria-label', row.name);
      if (row.id) sec.setAttribute('data-row-id', row.id);
      var rowEl = sec.children[1];
      var items = (row.items || []).map(normalize);
      var cs = cards(rowEl);
      cs.forEach(function (c, j) {
        ensureCardText(c);
        if (items[j]) { c.style.display = ''; fillCard(c, items[j]); }
        else c.style.display = 'none';
      });
      rowOf['m3:row' + (idx + 1)] = items;
      log('row' + (idx + 1) + ' 真数据 ' + items.length + ' 项 (' + (row.id || '') + ')');
      if (items.some(function (it) { return !hasImg(it); })) fillRowPics(row, items, idx);
    });
    // 真实数据行数少于现有多余 section 时隐藏（离线回退不走这里）
    rowSections.forEach(function (sec, idx) {
      if (sec && !rows[idx]) sec.style.display = 'none';
    });

    // 底部条：没有当前播放曲目时才用 hero 填，避免把正在播的歌名盖成 hero 名；
    // 已有当前曲目则清缓存，让 syncBar 下一拍立刻显示真实歌曲。
    if (h) {
      var curSong = (window.VinyllaApp && window.VinyllaApp.queue)
        ? window.VinyllaApp.queue()[window.VinyllaApp.currentIndex()] : null;
      if (!curSong) {
        setCover(nowImg, h.img, h.id || h.name);
        if (nowTitle) nowTitle.textContent = h.name || '—';
        if (nowArtist) nowArtist.textContent = h.singer || '';
      } else {
        barLast = {};
      }
    }
    wireFocus();
    // hero 多源轮播（heroes[] 优先，退回单张 hero）：渲染/自动切/左右切/去重 都归 M3Hero
    if (window.M3Hero) window.M3Hero.onHomeData(d);
  }

  function load() {
    if (!N || !N.api) { log('无 bridge，保持设计稿本地内容'); if (window.VinyllaOffline) window.VinyllaOffline(true, '离线数据'); return; }
    var cached = cacheGet(CACHE_KEY);
    if (cached) { log('cache hit home → 先用缓存渲染'); applyHome(cached); }
    N.api('/api/home', {}).then(function (res) {
      var d = (res && res.data) || {};
      if (d && (d.rows || d.hero)) { cachePut(CACHE_KEY, d); applyHome(d); log('home fresh applied'); }
      else if (!cached) applyHome(d);
    }).catch(function (e) {
      log('api/home 失败 code=' + (e && e.code) + (cached ? ' → 保留缓存' : ' → 保持本地 fixture'));
      if (!cached && window.VinyllaOffline) window.VinyllaOffline(true, '离线数据');
    });
  }

  // ---------------- 播放 ----------------

  function playRow(area, i) {
    var list = rowOf[area] || [];
    if (!list.length) { log('该行没有真数据，播 hero 所在榜单一首也没有；忽略'); return; }
    queue = list.slice(0, 8);
    if (A) { A.playIndex(i, queue); log('play ' + area + '#' + i + ' id=' + queue[i].id); }
  }

  // 动态行统一用事件委托（新克隆出来的 row3/row4 也能点）
  if (homeMain) homeMain.addEventListener('click', function (e) {
    var card = e.target && e.target.closest ? e.target.closest('article') : null;
    if (!card) return;
    var rows = rowEls();
    var rowEl = card.parentElement;
    var idx = rows.indexOf(rowEl);
    if (idx < 0) return;
    playRow('m3:row' + (idx + 1), cards(rowEl).indexOf(card));
  });
  if (heroPlay) heroPlay.addEventListener('click', function (e) { e.stopPropagation(); if (window.M3Hero) window.M3Hero.playCurrent(); else playRow('m3:row1', 0); });
  if (hero) hero.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('.hero-arrow')) return; if (window.M3Hero) window.M3Hero.playCurrent(); else playRow('m3:row1', 0); });

  if (btnPlay) btnPlay.addEventListener('click', function () { if (A) A.togglePlay(); });
  if (btnPrev) btnPrev.addEventListener('click', function () { if (A) A.playIndex(A.currentIndex() - 1, null, { nav: false }); });
  if (btnNext) btnNext.addEventListener('click', function () { if (A) A.playIndex(A.currentIndex() + 1, null, { nav: false }); });

  function fmt(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }

  var barLast = {};
  function syncBar() {
    if (!A || !A.playerState) return;
    var st = A.playerState();
    if (!st || !st.title) return;
    var titleText = st.title + (st.degraded ? '（实际 ' + (st.qualityActual || '128k') + '）' : '');
    if (nowTitle && barLast.title !== titleText) { barLast.title = titleText; nowTitle.textContent = titleText; }
    var artistText = st.artist || '';
    if (nowArtist && barLast.artist !== artistText) { barLast.artist = artistText; nowArtist.textContent = artistText; }
    var curText = fmt(st.position);
    if (nowCur && barLast.cur !== curText) { barLast.cur = curText; nowCur.textContent = curText; }
    var durText = fmt(st.duration);
    if (nowDur && barLast.dur !== durText) { barLast.dur = durText; nowDur.textContent = durText; }
    var w = (st.duration ? Math.min(100, 100 * (st.position || 0) / st.duration) : 0) + '%';
    if (nowBar && barLast.w !== w) { barLast.w = w; nowBar.style.width = w; }
    var glyphText = st.playing ? 'pause' : 'play_arrow';
    var glyphVar = st.playing ? "'FILL' 1" : "'FILL' 0";
    if (glyphText + glyphVar !== barLast.glyph) {
      barLast.glyph = glyphText + glyphVar;
      var glyph = btnPlay && btnPlay.querySelector('.material-symbols-outlined');
      if (glyph) {
        glyph.textContent = glyphText;
        glyph.style.fontVariationSettings = glyphVar;
      }
    }
    var qi = window.VinyllaApp ? A.currentIndex() : -1;
    var coverUrl = (queue[qi] && queue[qi].img) || null;
    if (coverUrl && barLast.cover !== coverUrl) { barLast.cover = coverUrl; setCover(nowImg, coverUrl, (queue[qi] && queue[qi].id) || ''); }
  }
  setInterval(syncBar, 300);

  // ---------------- 启动 ----------------

  wireFocus();

  load();
  log('m3 ready: rail=' + railItems().length + ' rows=' + rowEls().length + ' row1=' + cards(sec1 && sec1.children[1]).length + ' row2=' + cards(sec2 && sec2.children[1]).length);
})();
