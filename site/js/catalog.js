/* onto.vaimee.com: term search and "copy IRI" buttons on the landing page.
 *
 * The search runs in the browser. rdf2html writes /search-index.json at build
 * time, one entry per term of every ontology; it is fetched on first use and
 * filtered on input.
 */
(function () {
  'use strict';

  var MAX_RESULTS = 50;

  var input = document.getElementById('term-search');
  var panel = document.getElementById('search-results');
  var status = document.getElementById('search-status');
  var list = document.getElementById('search-list');

  var index = null;      // { ontologies: {name: title}, terms: [...] } once loaded
  var loading = null;    // the pending fetch, so it only happens once
  var selected = -1;     // keyboard-highlighted result

  // Lower case and strip accents, so "agora" finds "Agorà".
  function fold(text) {
    return (text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function loadIndex() {
    if (!loading) {
      loading = fetch('/search-index.json')
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(function (data) {
          data.terms.forEach(function (t) {
            t._label = fold(t.label);
            t._curie = fold(t.curie);
            t._text = fold(t.definition);
          });
          index = data;
          return data;
        })
        .catch(function (error) {
          loading = null; // allow a retry on the next keystroke
          throw error;
        });
    }
    return loading;
  }

  // Every word typed must match somewhere; matches in the label weigh most.
  function score(term, words) {
    var total = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      var s = 0;
      if (term._label === w) s = 100;
      else if (term._label.indexOf(w) === 0) s = 60;
      else if ((' ' + term._label).indexOf(' ' + w) !== -1) s = 40;
      else if (term._label.indexOf(w) !== -1) s = 30;
      else if (term._curie.indexOf(w) !== -1) s = 20;
      else if (term._text.indexOf(w) !== -1) s = 5;
      if (s === 0) return 0;
      total += s;
    }
    return total;
  }

  function highlight(label, words) {
    var folded = fold(label);
    var marks = new Array(label.length).fill(false);
    words.forEach(function (w) {
      var at = folded.indexOf(w);
      while (w && at !== -1) {
        for (var k = at; k < at + w.length; k++) marks[k] = true;
        at = folded.indexOf(w, at + w.length);
      }
    });
    var html = '';
    var open = false;
    for (var i = 0; i < label.length; i++) {
      if (marks[i] && !open) { html += '<mark>'; open = true; }
      if (!marks[i] && open) { html += '</mark>'; open = false; }
      html += escapeHtml(label[i]);
    }
    return open ? html + '</mark>' : html;
  }

  function show(visible) {
    panel.hidden = !visible;
    input.setAttribute('aria-expanded', visible ? 'true' : 'false');
    if (!visible) input.removeAttribute('aria-activedescendant');
  }

  function render(query) {
    var words = fold(query).split(/\s+/).filter(Boolean);
    selected = -1;
    input.removeAttribute('aria-activedescendant');

    if (!words.length) {
      show(false);
      list.innerHTML = '';
      return;
    }

    var hits = [];
    index.terms.forEach(function (term) {
      var s = score(term, words);
      if (s) hits.push({ term: term, score: s });
    });
    hits.sort(function (a, b) {
      return b.score - a.score || a.term.label.localeCompare(b.term.label);
    });

    var shown = hits.slice(0, MAX_RESULTS);
    status.textContent = hits.length === 0
      ? 'No terms match "' + query.trim() + '".'
      : hits.length + (hits.length === 1 ? ' term' : ' terms') +
        (hits.length > MAX_RESULTS ? ', showing the best ' + MAX_RESULTS + '. Add a word to narrow it down.' : '');

    list.innerHTML = shown.map(function (hit, i) {
      var t = hit.term;
      return '<li role="presentation"><a role="option" id="result-' + i + '" href="' + escapeHtml(t.href) + '">' +
        '<span class="r-label">' + highlight(t.label, words) + '</span>' +
        '<span class="r-kind">' + escapeHtml(t.kind) + '</span>' +
        '<span class="r-meta">' + escapeHtml(t.curie) + ' · ' + escapeHtml(index.ontologies[t.ontology] || t.ontology) + '</span>' +
        (t.definition ? '<span class="r-def">' + escapeHtml(t.definition) + '</span>' : '') +
        '</a></li>';
    }).join('');
    show(true);
  }

  function search() {
    var query = input.value;

    // Mirror the query in the URL (?q=).
    var url = new URL(window.location.href);
    if (query.trim()) url.searchParams.set('q', query.trim());
    else url.searchParams.delete('q');
    history.replaceState(null, '', url);

    if (index) {
      render(query);
      return;
    }
    status.textContent = 'Loading terms…';
    show(!!query.trim());
    loadIndex()
      .then(function () { render(input.value); })
      .catch(function () {
        status.textContent = 'The term index could not be loaded. Please try again.';
        show(true);
      });
  }

  function move(step) {
    var options = list.querySelectorAll('[role="option"]');
    if (!options.length) return;
    if (selected >= 0) options[selected].setAttribute('aria-selected', 'false');
    selected = (selected + step + options.length) % options.length;
    options[selected].setAttribute('aria-selected', 'true');
    options[selected].scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', options[selected].id);
  }

  if (input) {
    input.addEventListener('input', search);
    input.addEventListener('focus', function () { loadIndex().catch(function () {}); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
      else if (event.key === 'Enter' && selected >= 0) {
        event.preventDefault();
        list.querySelectorAll('[role="option"]')[selected].click();
      } else if (event.key === 'Escape') {
        input.value = '';
        search();
      }
    });

    // "/" focuses the search box.
    document.addEventListener('keydown', function (event) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (event.key === '/' && !typing) {
        event.preventDefault();
        input.focus();
      }
    });

    // Example searches under the box.
    document.querySelectorAll('[data-example]').forEach(function (button) {
      button.addEventListener('click', function () {
        input.value = button.dataset.example;
        input.focus();
        search();
      });
    });

    // Prefill from ?q=.
    var initial = new URL(window.location.href).searchParams.get('q');
    if (initial) {
      input.value = initial;
      search();
    }
  }

  // Copy an ontology IRI to the clipboard.
  document.querySelectorAll('[data-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(button.dataset.copy).then(function () {
        var label = button.textContent;
        button.textContent = 'Copied';
        setTimeout(function () { button.textContent = label; }, 1500);
      });
    });
  });
})();
