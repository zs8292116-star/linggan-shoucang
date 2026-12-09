/* 图片数据登记：covers.js、各案例 photos/<id>.js、long-<id>.js 通过这里登记 base64 */
(function () {
  window.__PHOTO_DATA = window.__PHOTO_DATA || {};
  window.__PHOTO_FULL = window.__PHOTO_FULL || {};
  window.__LONG_DATA = window.__LONG_DATA || {};
  window.__regPhotos = function (caseId, map, isFull) {
    if (caseId === "__covers__") {
      for (var k in map) {
        window.__PHOTO_DATA[k] = window.__PHOTO_DATA[k] || {};
        window.__PHOTO_DATA[k].__cover__ = map[k];
      }
      return;
    }
    var store = (window.__PHOTO_DATA[caseId] = window.__PHOTO_DATA[caseId] || {});
    for (var f in map) store[f] = map[f];
    if (isFull) window.__PHOTO_FULL[caseId] = true;
  };
  window.__regLong = function (caseId, dataUrl) {
    window.__LONG_DATA[caseId] = dataUrl;
  };
})();
