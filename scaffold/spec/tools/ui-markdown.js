// Markdown renderer for the living-spec web page. Runs in Node (require) and as a
// plain browser <script> (window.lsMarkdown). Spec text ends up inside the product
// owner's page, so the rule is: escape everything first, then add only the tags we
// generate ourselves. Raw HTML in the input never comes through.
(function () {
  'use strict';

  var HAS = Object.prototype.hasOwnProperty;

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Last path segment without its extension; never returns a directory path.
  function baseName(p) {
    var parts = p.split(/[\\/]/).filter(Boolean);
    var last = parts.length ? parts[parts.length - 1] : '';
    return last.replace(/\.[^.]*$/, '') || last;
  }

  // Inline formatting. Works on the escaped text of one line or block, so nothing
  // here can introduce markup other than the tags written in this function.
  function inline(raw, titleMap) {
    // NUL marks stashed HTML, so strip it from input first: it cannot be forged.
    var text = esc(String(raw).replace(/\u0000/g, ''));
    var stash = [];
    function hold(html) {
      stash.push(html);
      return '\u0000' + (stash.length - 1) + '\u0000';
    }

    // Code spans first: their content is left alone by everything below.
    text = text.replace(/`([^`]+)`/g, function (_m, code) {
      return hold('<code>' + code + '</code>');
    });

    // Wikilinks: [[id]], [[id|label]], [[sources/x.md|label]]. Shown as the title,
    // else the label, else the bare id (or file base name). Never as a path.
    text = text.replace(/\[\[([^\[\]|]+?)(?:\|([^\[\]]*))?\]\]/g, function (_m, target, label) {
      target = target.trim();
      if (HAS.call(titleMap, target)) return hold(titleMap[target]);
      label = label ? label.trim() : '';
      if (label) return hold(label);
      return hold(/[\\/]/.test(target) ? baseName(target) : target);
    });

    // Links: only absolute http(s) URLs become anchors; any other target shows its
    // label as plain text. The URL is already escaped, so it is safe in the attribute.
    text = text.replace(/\[([^\[\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, function (_m, label, url) {
      var shown = emphasis(label);
      if (!/^https?:\/\//i.test(url)) return hold(shown);
      return hold('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + shown + '</a>');
    });

    text = emphasis(text);

    // Put stashed HTML back; stashed pieces may contain earlier stashes.
    var guard = 0;
    while (/\u0000\d+\u0000/.test(text) && guard++ < 10) {
      text = text.replace(/\u0000(\d+)\u0000/g, function (_m, i) {
        return stash[Number(i)];
      });
    }
    return text;
  }

  function emphasis(text) {
    return text
      .replace(/\*\*(?![\s*])(.+?)(?<![\s*])\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])_(?![\s_])([^_]+?)(?<![\s_])_(?!\w)/g, '$1<em>$2</em>')
      .replace(/\*(?![\s*])([^*]+?)(?<![\s*])\*/g, '<em>$1</em>');
  }

  function render(md, titles) {
    if (typeof md !== 'string' || !md) return '';

    // Titles looked up by escaped id, because lookups happen on escaped text.
    var titleMap = Object.create(null);
    if (titles && typeof titles === 'object') {
      Object.keys(titles).forEach(function (k) {
        if (typeof titles[k] === 'string') titleMap[esc(k)] = esc(titles[k].replace(/\u0000/g, ''));
      });
    }

    // HTML comments are dropped before anything else sees the text.
    var lines = md.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n?/g, '\n').split('\n');

    var out = [];
    var para = [];
    var list = null; // { tag: 'ul'|'ol', items: [string] }

    function flushPara() {
      if (para.length) out.push('<p>' + inline(para.join(' '), titleMap) + '</p>');
      para = [];
    }
    function flushList() {
      if (list) {
        out.push('<' + list.tag + '>' + list.items.map(function (i) {
          return '<li>' + inline(i, titleMap) + '</li>';
        }).join('') + '</' + list.tag + '>');
      }
      list = null;
    }

    lines.forEach(function (line) {
      var m;
      if (/^\s*$/.test(line)) {
        flushPara();
        flushList();
      } else if ((m = /^(#{3,4})\s+(.*)$/.exec(line))) {
        flushPara();
        flushList();
        var tag = m[1].length === 3 ? 'h4' : 'h5';
        out.push('<' + tag + '>' + inline(m[2].trim(), titleMap) + '</' + tag + '>');
      } else if ((m = /^\s*(?:(-)|\d+\.)\s+(.*)$/.exec(line))) {
        flushPara();
        var kind = m[1] ? 'ul' : 'ol';
        if (list && list.tag !== kind) flushList();
        if (!list) list = { tag: kind, items: [] };
        list.items.push(m[2].trim());
      } else if (list) {
        // Wrapped continuation of the previous list item.
        list.items[list.items.length - 1] += ' ' + line.trim();
      } else {
        para.push(line.trim());
      }
    });
    flushPara();
    flushList();
    return out.join('\n');
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { render: render };
  else window.lsMarkdown = { render: render };
})();
