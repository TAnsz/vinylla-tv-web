/* M3 歌单广场（playlist.html 设计稿原样）：平台 chip ×5 + 4 列 8 张卡 + 底部三键
   数据：/api/playlist/hot?source=<chip>；kw → code 2005 / 5xx 一律空态 + 重试，不弹错误框；
   失败回退设计稿本地内容 + 「离线数据」角标。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;

  var chips = Array.prototype.slice.call(document.querySelectorAll('button.filter-chip'));
  var cards = Array.prototype.slice.call(document.querySelectorAll('article.playlist-card'));
  var footer = document.querySelector('footer');
  var mains = document.querySelector('main');

  var SOURCES = ['all', 'tx', 'kw', 'kg', 'mg'];
  var cur = 'all';
  var curItems = [];   // 最近一次 /api/playlist/hot 的歌单列表（卡片点开进详情用）
  var emptyBox = null;

  function log(m) { if (N && N.log) N.log('i', 'pl ' + m); }

  function ensureIds() {
    if (chips.length && chips[0].parentElement) chips[0].parentElement.id = 'chips';
    if (cards.length && cards[0].parentElement) cards[0].parentElement.id = 'cards';
    if (footer) footer.id = 'bottom';
  }

  function setCover(img, url, local) {
    if (!img) return;
    // 统一走 native-bridge.js 的全局兜底：先回退本地封面（data-local），再不行显示渐变色块
    var lb = local || 'img/p1.jpg';
    img.removeAttribute('data-local-tried');
    img.setAttribute('data-local', lb);
    if (!url) { img.setAttribute('data-local-tried', '1'); img.src = lb; return; }
    img.src = url;
  }

  function localFor(i) {
    return window.VinyllaPlaceholderImage ? window.VinyllaPlaceholderImage('playlist-' + i) : 'img/ph-1.svg';
  }

  function fmtPlay(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
    return String(n);
  }

  function showEmpty(text) {
    if (!emptyBox) {
      emptyBox = document.createElement('div');
      emptyBox.className = 'is-empty bg-surface-container rounded-[20px] mt-8';
      mains.appendChild(emptyBox);
    }
    emptyBox.style.display = '';
    emptyBox.innerHTML = '<div class="font-headline-sm text-headline-sm">' + text + '</div>' +
      '<div class="font-label-lg text-label-lg text-on-surface-variant">按确定键重试，或用左右键换一个平台</div>';
    emptyBox.setAttribute('data-focusable', '');
    emptyBox.setAttribute('tabindex', '-1');
    if (F) {
      F.defineArea('pl:empty', { axis: 'y', itemCount: 1, exitKeys: { up: 'pl:chips', left: 'm3:rail' } });
      F.setItems('pl:empty', ['pl:empty:0']);
      // rail 切页刚落在左栏时别把焦点抢走（错误态也不能动用户刚点的按钮）
      if (String(F.current() || '').indexOf('m3:rail:') !== 0) F.focus('pl:empty:0');
    }
    if (cards.length && cards[0].parentElement) cards[0].parentElement.style.display = 'none';
  }

  function hideEmpty() {
    if (emptyBox) emptyBox.style.display = 'none';
    if (cards.length && cards[0].parentElement) cards[0].parentElement.style.display = '';
    if (F) F.setItems('pl:empty', []);
  }

  function fillCards(list) {
    cards.forEach(function (card, i) {
      var it = list[i];
      if (!it) { card.style.display = 'none'; return; }
      card.style.display = '';
      var img = card.querySelector('img');
      setCover(img, it.cover, localFor(i));
      var title = card.querySelector('h3, h2, .font-label-lg');
      if (title) title.textContent = it.name || it.title || '未命名歌单';
      var sub = card.querySelector('p');
      if (sub) {
        sub.textContent = (it.trackCount ? it.trackCount + ' 首 · ' : '') +
          (it.playCount ? fmtPlay(it.playCount) + ' 播放' : (it.author || ''));
      }
    });
  }

  function load(source) {
    cur = source;
    chips.forEach(function (c, i) {
      var on = SOURCES[i] === source;
      c.setAttribute('aria-current', on ? 'true' : 'false');
      c.className = c.className.replace(/bg-primary|text-on-primary/g, '').trim();
      if (on) c.classList.add('bg-primary', 'text-on-primary');
    });
    hideEmpty();
    if (!N || !N.api) { log('无 bridge，保持设计稿内容'); if (window.VinyllaOffline) window.VinyllaOffline(true, '离线数据'); return; }
    log('load source=' + source);
    N.api('/api/playlist/hot', { source: source === 'all' ? '' : source, page: 1, limit: 8 })
      .then(function (res) {
        var d = (res && res.data) || {};
        var list = (d.list || d.playlists || []).slice(0, 8);
        log('got ' + list.length);
        if (!list.length) { showEmpty('该平台暂不支持歌单列表'); return; }
        curItems = list;
        fillCards(list);
      })
      .catch(function (e) {
        var code = e && e.code;
        log('fail code=' + code);
        if (code === 2005) { showEmpty('该平台暂不支持歌单列表'); return; }
        // 5xx / 网络错误 / 其它：空态 + 可重试（不弹错误框），同时保留设计稿内容
        showEmpty('暂时取不到歌单（' + (code || '网络错误') + '）');
        if (window.VinyllaOffline) window.VinyllaOffline(true, '离线数据');
      });
  }

  // chip 点击 = 切平台；空态点击 = 重试
  chips.forEach(function (c, i) {
    c.setAttribute('data-focusable', '');
    c.setAttribute('tabindex', '-1');
    // 第 6/7 个 chip「收藏」「最近」不是平台筛选：直接进对应页
    var f = c.getAttribute('data-filter') || '';
    if (f === 'favorites' || f === 'recent' || i >= SOURCES.length) {
      c.onclick = function () { location.href = f === 'recent' ? 'recent.html' : 'favorites.html'; };
    } else {
      c.onclick = function () { load(SOURCES[i] || 'all'); };
    }
  });

  cards.forEach(function (card, i) {
    card.setAttribute('data-focusable', '');
    card.setAttribute('tabindex', '-1');
    card.onclick = function () {
      var it = curItems[i];
      if (it && it.id) {
        log('open card ' + i + ' id=' + it.id);
        location.href = 'playlist-detail.html?source=' + encodeURIComponent(it.source || (cur === 'all' ? 'tx' : cur)) +
          '&id=' + encodeURIComponent(it.id) + '&name=' + encodeURIComponent(it.name || '');
      } else { log('open card ' + i + ' 无真数据，忽略'); }
    };
  });

  var footBtns = footer ? Array.prototype.slice.call(footer.querySelectorAll('button')) : [];
  footBtns.forEach(function (b, i) { b.setAttribute('data-focusable', ''); b.setAttribute('tabindex', '-1'); });
  if (footBtns[0] && A) footBtns[0].onclick = function () { A.playIndex(A.currentIndex() - 1, null, { nav: false }); };
  if (footBtns[1] && A) footBtns[1].onclick = function () { A.togglePlay(); };
  if (footBtns[2] && A) footBtns[2].onclick = function () { A.playIndex(A.currentIndex() + 1, null, { nav: false }); };

  ensureIds();
  if (F) {
    F.defineArea('pl:chips', { axis: 'x', itemCount: chips.length, exitKeys: { up: 'm3:rail', down: 'pl:cards', left: 'm3:rail' } });
    F.setItems('pl:chips', chips.map(function (_, i) { return 'pl:chips:' + i; }));
    F.defineArea('pl:cards', { axis: 'grid', itemCount: cards.length, columnsPerRow: 4, leftAlwaysExit: true, exitKeys: { up: 'pl:chips', down: 'pl:bottom', left: 'm3:rail' } });
    F.setItems('pl:cards', cards.map(function (_, i) { return 'pl:cards:' + i; }));
    F.defineArea('pl:bottom', { axis: 'x', itemCount: footBtns.length, exitKeys: { up: 'pl:cards' } });
    F.setItems('pl:bottom', footBtns.map(function (_, i) { return 'pl:bottom:' + i; }));
    if (F.focusExact) F.focusExact('pl:chips:0'); else F.focus('pl:chips:0');
  }
  window.onBack = function () { location.href = 'home.html'; return true; };

  load('all');
})();
