/* ==========================================================================
   パスワード画面
   ・ページの中身（文章・カードのデータ・ゲーム）は payload.js に暗号化して入れてある。
     正しいパスワードから作った鍵でしか復号できない（パスワードそのものはどこにも書かれていない）。
   ・暗号：PBKDF2-SHA256 で鍵を作り、AES-256-CBC + HMAC-SHA256
   ・一度開いたら、そのタブを閉じるまでは再入力しなくてよい（sessionStorage に鍵を保存）
   ========================================================================== */
(function () {
  var STORE = 'eqcards-key';
  var THREE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
  var form = document.getElementById('lock-form');
  var input = document.getElementById('lock-pass');
  var eye = document.getElementById('lock-eye');
  var btn = document.getElementById('lock-btn');
  var msg = document.getElementById('lock-msg');
  var data = null;

  function bytes(b64) { return Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); }); }
  function b64(u8) { return btoa(String.fromCharCode.apply(null, u8)); }

  function loadScript(src) {
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = src; s.async = false;
      s.onload = function () { resolve(true); };
      s.onerror = function () { resolve(false); };   /* 球体などが読めなくても、本体は表示する */
      document.body.appendChild(s);
    });
  }
  function runInline(code) {
    var s = document.createElement('script');
    s.textContent = code;
    document.body.appendChild(s);
  }

  /* パスワード → 鍵（64バイト：前半＝暗号、後半＝改ざん検知） */
  function deriveBits(password) {
    var pw = new TextEncoder().encode(password.normalize('NFKC').trim());
    return crypto.subtle.importKey('raw', pw, 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(data.salt), iterations: data.iter }, k, 512);
    }).then(function (buf) { return new Uint8Array(buf); });
  }
  /* 鍵が正しければ中身を返す。違えば例外 */
  function open(bits) {
    var iv = bytes(data.iv), body = bytes(data.data), joined = new Uint8Array(iv.length + body.length);
    joined.set(iv, 0); joined.set(body, iv.length);
    return crypto.subtle.importKey('raw', bits.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
      .then(function (k) { return crypto.subtle.verify('HMAC', k, bytes(data.mac), joined); })
      .then(function (ok) {
        if (!ok) throw new Error('wrong');
        return crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-CBC', false, ['decrypt']);
      })
      .then(function (k) { return crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv }, k, body); })
      .then(function (plain) { return JSON.parse(new TextDecoder().decode(plain)); });
  }

  /* 中身を画面に組み立てる */
  function render(page) {
    var app = document.getElementById('eq-app');
    app.innerHTML = page.html;
    window.scrollTo(0, 0);
    loadScript(THREE_CDN)
      .then(function () { return loadScript('js/orb.js'); })
      .then(function () { return loadScript('js/common.js'); })
      .then(function () { return loadScript('js/saveimage.js'); })
      .then(function () {
        page.scripts.forEach(runInline);
        loadScript('js/eq-phrase.js');
        var lock = document.getElementById('eq-lock');
        if (lock) lock.addEventListener('click', function () {
          try { sessionStorage.removeItem(STORE); } catch (e) {}
          location.href = location.pathname;
        });
        if (location.hash.length > 1) {
          var el = document.getElementById(location.hash.slice(1));
          if (el) el.scrollIntoView();
        }
      });
  }

  /* パスワード画面の背景に、EQ Gate の球体を出す */
  function decorateLock() {
    form.parentNode.hidden = false;
    loadScript(THREE_CDN).then(function (ok) { if (ok) loadScript('js/orb.js'); });
    input.focus();
  }

  function fail(text) {
    msg.textContent = text;
    form.classList.remove('is-wrong'); void form.offsetWidth; form.classList.add('is-wrong');
  }
  function busy(on) {
    btn.disabled = on;
    btn.querySelector('span').textContent = on ? '確認しています' : 'ひらく';
  }

  eye.addEventListener('click', function () {
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.textContent = show ? '隠す' : '表示';
    eye.setAttribute('aria-pressed', String(show));
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (btn.disabled) return;
    if (!input.value.trim()) { fail('パスワードを入力してください。'); return; }
    if (!data) { fail('読み込み中です。少し待ってから、もう一度押してください。'); return; }
    if (!window.crypto || !crypto.subtle) { fail('このブラウザでは開けません。https のアドレスで開いてください。'); return; }
    msg.textContent = '';
    busy(true);
    var bits;
    deriveBits(input.value)
      .then(function (b) { bits = b; return open(b); })
      .then(function (page) {
        form.classList.remove('is-wrong'); form.classList.add('is-open');
        var saved = false;
        try { sessionStorage.setItem(STORE, JSON.stringify({ salt: data.salt, bits: b64(bits) })); saved = true; } catch (err) {}
        /* 球体を中身のページに合わせて作り直すため、読み込み直す。保存できないブラウザではそのまま表示 */
        setTimeout(function () { if (saved) location.reload(); else render(page); }, 450);
      })
      .catch(function () {
        busy(false);
        fail('パスワードが違います。');
        input.select();
      });
  });

  /* ---------- はじめ ---------- */
  form.parentNode.hidden = true;
  var s = document.createElement('script');
  s.src = 'payload.js?t=' + Date.now();
  s.onload = function () {
    data = window.EQLOCK;
    var saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(STORE)); } catch (e) {}
    if (saved && saved.salt === data.salt) {
      open(bytes(saved.bits)).then(render).catch(function () {
        try { sessionStorage.removeItem(STORE); } catch (e) {}
        decorateLock();
      });
    } else decorateLock();
  };
  s.onerror = function () { decorateLock(); fail('ページを読み込めませんでした。通信を確認してください。'); };
  document.body.appendChild(s);
})();
