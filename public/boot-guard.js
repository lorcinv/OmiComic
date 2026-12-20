/* ES5 classic script: it must run even if the app module cannot parse. */
(function () {
  var timer;
  window.addEventListener('message', function captureNativePort(event) {
    if (event.data !== 'omi-native' || !event.ports || !event.ports[0]) return;
    window.__omiNativePort = event.ports[0];
    if (typeof window.__omiNativePortListener === 'function') {
      var listener = window.__omiNativePortListener;
      window.__omiNativePortListener = null;
      listener(event.ports[0]);
    }
  });
  function show(message, stage) {
    var root = document.getElementById('root');
    if (!root || root.textContent || root.children.length) return;
    var panel = document.createElement('section');
    panel.setAttribute('role', 'alert');
    panel.style.cssText = 'padding:32px 24px;color:#243344;background:#f5f2eb;line-height:1.7;font:16px sans-serif;min-height:100vh;box-sizing:border-box';
    var title = document.createElement('h2');
    title.textContent = 'OmiComic 未能启动';
    var detail = document.createElement('p');
    detail.textContent = message;
    var help = document.createElement('p');
    help.textContent = '安卓设备请从系统官方应用商店更新 Android System WebView 或 Chrome，然后重新打开。若仍失败，请向开发者提供设备型号、安卓版本及下方内核版本。无需卸载应用或清除阅读数据。';
    var version = document.createElement('p');
    var match = /(?:Chrome|Chromium)\/([0-9.]+)/.exec(navigator.userAgent);
    var major = match ? parseInt(match[1].split('.')[0], 10) : 0;
    version.textContent = 'WebView / Chromium: ' + (match ? match[1] : '未知') + (stage ? ' [' + stage + ']' : '');
    var retry = document.createElement('button');
    retry.type = 'button'; retry.textContent = '重新打开';
    retry.style.cssText = 'padding:10px 18px;font:inherit';
    retry.onclick = function () { window.location.reload(); };
    panel.appendChild(title);panel.appendChild(detail);panel.appendChild(help);panel.appendChild(version);panel.appendChild(retry);
    root.appendChild(panel);
    window.clearTimeout(timer);
  }
  window.addEventListener('error', function (event) {
    var msg = event && typeof event.message === 'string' ? event.message : '';
    if (/^ResizeObserver loop/i.test(msg)) return;
    var target = event.target;
    if (target && target.tagName === 'SCRIPT') {
      show('界面资源未能正确加载，请重新打开应用。', 'STAGE=script');
      return;
    }
    if (target === window) {
      var match = /(?:Chrome|Chromium)\/([0-9.]+)/.exec(navigator.userAgent);
      var major = match ? parseInt(match[1].split('.')[0], 10) : 0;
      show(
        major >= 100
          ? '界面初始化时发生异常，请点击下方重新打开；若多次出现，请把下方版本与代码发给开发者。'
          : '界面加载失败，可能是系统网页内核过旧或应用资源未正确加载。',
        'STAGE=runtime'
      );
    }
  }, true);
  window.addEventListener('unhandledrejection', function () {
    show('界面初始化失败，请重新打开后重试。', 'STAGE=rejection');
  });
  timer = window.setTimeout(function () {
    show('界面未能完成初始化，请重新打开后重试。', 'STAGE=timeout');
  }, 20000);
}());
