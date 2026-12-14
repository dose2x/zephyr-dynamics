/* AI news: reads data/ai-news.json (kept fresh by .github/workflows/ai-news.yml) and lists the headlines.
   Same-origin only, built with textContent (never innerHTML), and the section stays hidden if there's nothing to show. */
(function () {
  var section = document.getElementById('news');
  var list = section && section.querySelector('.news__list');
  var stamp = section && section.querySelector('.news__updated');
  if (!section || !list || !window.fetch) return;

  function ago(iso) {
    var mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (!isFinite(mins)) return '';
    if (mins < 60) return Math.max(mins, 1) + 'm ago';
    var h = Math.round(mins / 60);
    if (h < 48) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  fetch('data/ai-news.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (data) {
      var items = (data && Array.isArray(data.items) ? data.items : []).filter(function (i) {
        return i && typeof i.title === 'string' && typeof i.link === 'string' && /^https:\/\//.test(i.link);
      });
      if (!items.length) return;

      items.forEach(function (i, n) {
        var li = el('li', 'news__item');
        var a = el('a', 'news__link');
        a.href = i.link;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.appendChild(el('span', 'news__pos', 'P' + (n + 1)));
        a.appendChild(el('span', 'news__headline', i.title));
        var meta = el('span', 'news__meta');
        meta.appendChild(el('span', 'news__src', i.source || ''));
        if (i.date) {
          var t = el('time', '', ago(i.date));
          t.dateTime = i.date;
          meta.appendChild(t);
        }
        a.appendChild(meta);
        a.appendChild(el('span', 'sr-only', ' (opens in a new tab)'));
        li.appendChild(a);
        list.appendChild(li);
      });

      if (stamp && data.updated) stamp.textContent = 'Updated ' + ago(data.updated);
      section.hidden = false;
    })
    .catch(function () { /* no news file yet, or offline: leave the section hidden */ });
})();
