/* 我的收藏：localStorage（键 vinylla:favorites），存完整 musicInfo 数组（原始对象，含 id/source/types）。
   player 页 ♥ 添加/取消；favorites 页列出并点歌即播。纯 UI 层，不联网。 */
(function (global) {
  'use strict';
  var KEY = 'vinylla:favorites';

  function read() {
    try {
      var a = JSON.parse(global.localStorage.getItem(KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function write(list) { try { global.localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {} }
  function sameId(a, b) { return String(a && a.id) === String(b && b.id); }

  /** 从队列归一化项里取一份完整 musicInfo 存（优先 raw info；没有就按契约字段重建） */
  function infoOf(item) {
    if (item && item.info && typeof item.info === 'object' && item.info.id != null) return item.info;
    if (!item) return null;
    return {
      id: item.id, source: item.source || '', name: item.title || item.name || '',
      singer: item.artist || item.singer || '', albumName: item.album || item.albumName || '',
      interval: item.duration || item.interval || 0, img: item.img || ''
    };
  }

  global.VinyllaFav = {
    KEY: KEY,
    all: read,
    count: function () { return read().length; },
    has: function (id) { return read().some(function (f) { return sameId(f, { id: id }); }); },
    /** 加/取消收藏；返回切换后是否已收藏 */
    toggle: function (item) {
      var list = read();
      var raw = infoOf(item);
      if (!raw || !raw.id) return false;
      var i = -1;
      for (var k = 0; k < list.length; k++) { if (sameId(list[k], raw)) { i = k; break; } }
      if (i >= 0) { list.splice(i, 1); write(list); return false; }
      list.unshift(raw);
      write(list);
      return true;
    },
    remove: function (id) {
      var list = read().filter(function (f) { return !sameId(f, { id: id }); });
      write(list);
      return list.length;
    }
  };
})(window);
