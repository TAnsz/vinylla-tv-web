/* M3 左栏 rail 共用路由（home / charts / playlist 三屏都加载它）
   设计稿里的 <a href="#"> 全部由这里接管；当前页靠页面自身的 aria-current 高亮，别再手写 */
(function () {
  'use strict';
  var ROUTES = [
    { file: 'home', href: 'home.html', name: '首页' },
    { file: 'charts', href: 'charts.html', name: '热门单曲' },
    { file: 'playlist', href: 'playlist.html', name: '歌单' },
    { file: 'search', href: 'search.html', name: '搜索' },
    { file: 'settings', href: 'settings.html', name: '设置' }
  ];
  var page = (document.body && document.body.getAttribute('data-page')) || 'home';
  var nav = document.querySelector('aside nav');
  if (!nav) return;
  var items = Array.prototype.slice.call(nav.querySelectorAll('a'));
  items.forEach(function (a, i) {
    var r = ROUTES[i];
    if (!r) return;
    a.removeAttribute('href');
    if (r.file === page) a.setAttribute('aria-current', 'page');
    a.addEventListener('click', function (e) {
      e.preventDefault();
      if (r.file === page) return;
      if (window.Native && window.Native.log) window.Native.log('i', 'rail -> ' + r.href);
      // 落地后焦点停回刚点的这一项 rail（新页脚本首批 focus 调用会先消费这个 landing）
      if (window.VinyllaNav && window.VinyllaNav.land) window.VinyllaNav.land('m3:rail:' + i);
      location.href = r.href;
    });
  });
  // rail 自身也是导航区：上下走五项，向右进内容区（'@content' 由引擎解析为该页第一个内容区）
  var aside = document.querySelector('aside');
  if (aside) {
    aside.id = 'rail';
    // 有常驻播放条的页面：rail 底部要留出播放条高度（否则底部状态块被条压住/裁掉）
    if (document.querySelector('footer')) aside.classList.add('rail-has-bar');
  }
  var F = window.VinyllaNav;
  if (F) {
    items.forEach(function (a, i) {
      a.setAttribute('data-focusable', '');
      a.setAttribute('tabindex', '-1');
      a.setAttribute('data-nav-key', 'm3:rail:' + i);
    });
    F.defineArea('m3:rail', { axis: 'y', itemCount: items.length, exitKeys: { right: '@content', left: '@content' } });
    F.setItems('m3:rail', items.map(function (_, i) { return 'm3:rail:' + i; }));
  }

  // 底部播放条：点封面/曲名 → 正在播放页（player 页自身不跳）
  var footer = document.querySelector('footer');
  if (footer && page !== 'player') {
    var opens = footer.querySelectorAll('img, .min-w-0, .flex-col');
    Array.prototype.forEach.call(opens, function (el) {
      el.style.cursor = 'pointer';
      el.addEventListener('click', function () { location.href = 'player.html'; });
    });
  }

  window.VinyllaRail = { page: page, routes: ROUTES };
})();
