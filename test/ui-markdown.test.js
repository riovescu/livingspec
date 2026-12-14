'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.join(__dirname, '..', 'scaffold', 'spec', 'tools', 'ui-markdown.js');
const { render } = require(SRC);

test('escapes html', () => {
  const out = render('<script>alert(1)</script>', {});
  assert.ok(out.includes('&lt;script&gt;'));
  assert.ok(!out.includes('<script'));
  assert.equal(render('<img src=x onerror="a()">', {}), '<p>&lt;img src=x onerror=&quot;a()&quot;&gt;</p>');
});

test('input entities are escaped again, never decoded', () => {
  assert.equal(render("&lt;b&gt; &amp; 'q'", {}), '<p>&amp;lt;b&amp;gt; &amp;amp; &#39;q&#39;</p>');
});

test('renders lists and bold', () => {
  assert.equal(render('- **a** b', {}), '<ul><li><strong>a</strong> b</li></ul>');
});

test('renders ordered lists, and switches list type', () => {
  assert.equal(render('1. one\n2. two', {}), '<ol><li>one</li><li>two</li></ol>');
  assert.equal(render('- a\n1. b', {}), '<ul><li>a</li></ul>\n<ol><li>b</li></ol>');
});

test('list continuation line joins the item; blank line ends the list', () => {
  assert.equal(render('- a\n  more\n\nafter', {}), '<ul><li>a more</li></ul>\n<p>after</p>');
});

test('paragraphs split on blank lines and join wrapped lines', () => {
  assert.equal(render('one\ntwo\n\nthree', {}), '<p>one two</p>\n<p>three</p>');
});

test('headings ### and #### become h4 and h5', () => {
  assert.equal(render('### Title\n#### Sub **x**', {}), '<h4>Title</h4>\n<h5>Sub <strong>x</strong></h5>');
});

test('other heading levels and unknown block syntax are escaped paragraph text', () => {
  assert.equal(render('## Why', {}), '<p>## Why</p>');
  assert.equal(render('> quote <b>', {}), '<p>&gt; quote &lt;b&gt;</p>');
  assert.equal(render('| a | b |\n|---|---|', {}), '<p>| a | b | |---|---|</p>');
});

test('italic with _ and *, and no italic inside words', () => {
  assert.equal(render('_a_ and *b*', {}), '<p><em>a</em> and <em>b</em></p>');
  assert.equal(render('snake_case_name and 2 * 3 * 4', {}), '<p>snake_case_name and 2 * 3 * 4</p>');
});

test('inline code is not further formatted or linked', () => {
  assert.equal(render('`**x** <b> [[REQ-1]]`', { 'REQ-1': 'T' }), '<p><code>**x** &lt;b&gt; [[REQ-1]]</code></p>');
});

test('http and https links open safely in a new tab', () => {
  assert.equal(
    render('[site](https://example.com/a?b=1&c=2)', {}),
    '<p><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">site</a></p>'
  );
  assert.ok(render('[s](http://example.com)', {}).includes('href="http://example.com"'));
});

test('link urls are not touched by emphasis', () => {
  const out = render('[s](https://e.com/_x_/*y*/)', {});
  assert.ok(out.includes('href="https://e.com/_x_/*y*/"'));
  assert.ok(!out.includes('<em>'));
});

test('link text can be formatted', () => {
  assert.ok(render('[**b**](https://e.com)', {}).includes('><strong>b</strong></a>'));
});

test('javascript: links are not links', () => {
  const out = render('[x](javascript:alert(1))', {});
  assert.ok(!out.includes('<a'));
  assert.ok(!out.includes('href'));
  assert.ok(out.includes('x'));
});

test('data:, mixed-case scheme tricks and relative links are not links', () => {
  for (const md of ['[x](data:text/html,hi)', '[x](JaVaScript:alert(1))', '[x](../secret.md)', '[x](/etc/passwd)', '[x]( https://e.com)', '[x](//evil.com)']) {
    const out = render(md, {});
    assert.ok(!out.includes('<a'), md);
  }
  assert.ok(render('[x](data:text/html,hi)', {}).includes('x'));
});

test('quotes in a url cannot break out of the attribute', () => {
  const out = render('[x](https://e.com/"onmouseover="alert(1))', {});
  assert.ok(!out.includes('" onmouseover'));
  assert.ok(!/href="[^"]*"[^>]*onmouseover=/.test(out));
});

test('wikilink shows title', () => {
  const out = render('See [[REQ-012]].', { 'REQ-012': 'Only the Publish click publishes' });
  assert.ok(out.includes('Only the Publish click publishes'));
  assert.ok(!out.includes('REQ-012'));
});

test('wikilink title wins over the label; titles are escaped', () => {
  const out = render('[[REQ-1|label]]', { 'REQ-1': '<i>T</i> & co' });
  assert.equal(out, '<p>&lt;i&gt;T&lt;/i&gt; &amp; co</p>');
});

test('wikilink to a missing id shows the label, else the bare id', () => {
  assert.equal(render('[[REQ-9|Nine]]', {}), '<p>Nine</p>');
  assert.equal(render('[[REQ-9]]', {}), '<p>REQ-9</p>');
});

test('source wikilinks show the label or the base name, never the path', () => {
  assert.equal(render('[[sources/interviews/call-1.md|The call]]', {}), '<p>The call</p>');
  const out = render('[[sources/interviews/call-1.md]]', {});
  assert.equal(out, '<p>call-1</p>');
  assert.ok(!out.includes('sources'));
  assert.ok(!out.includes('.md'));
  assert.equal(render('[[sources\\a\\b.notes.md]]', {}), '<p>b.notes</p>');
});

test('wikilink with a known source title shows the title', () => {
  assert.equal(render('[[sources/x.md|l]]', { 'sources/x.md': 'Kickoff notes' }), '<p>Kickoff notes</p>');
});

test('wikilink lookups ignore inherited object keys', () => {
  assert.equal(render('[[constructor]] [[__proto__]] [[toString]]', {}), '<p>constructor __proto__ toString</p>');
});

test('wikilink ids with special characters look up correctly and stay escaped', () => {
  assert.equal(render("[[A'B]]", { "A'B": 'Quote' }), '<p>Quote</p>');
  assert.equal(render('[[<b>]]', {}), '<p>&lt;b&gt;</p>');
});

test('control characters in titles are dropped', () => {
  assert.equal(render('[[R]]', { R: 'a\u00000\u0000b' }), '<p>a0b</p>');
});

test('missing titles argument is tolerated', () => {
  assert.equal(render('[[REQ-1]]'), '<p>REQ-1</p>');
});

test('drops html comments', () => {
  assert.equal(render('a <!-- hidden --> b', {}), '<p>a  b</p>');
  assert.equal(render('before\n<!--\nmulti\nline\n-->\n\nafter', {}), '<p>before</p>\n<p>after</p>');
  assert.ok(!render('<!-- x -->', {}).includes('x'));
});

test('an unterminated comment is escaped text, not dropped markup', () => {
  assert.equal(render('<!-- open', {}), '<p>&lt;!-- open</p>');
});

test('empty and non-string input give an empty string', () => {
  assert.equal(render('', {}), '');
  assert.equal(render(undefined, {}), '');
  assert.equal(render(null, {}), '');
});

test('windows line endings are handled', () => {
  assert.equal(render('- a\r\n- b\r\n\r\ntext', {}), '<ul><li>a</li><li>b</li></ul>\n<p>text</p>');
});

test('control characters cannot forge internal placeholders', () => {
  const out = render('`x` \u00000\u0000', {});
  assert.ok(!out.includes('\u0000'));
  assert.equal(out, '<p><code>x</code> 0</p>');
});

test('real spec flavour renders without raw html', () => {
  const md = '## Statement\n\nAn engineer can click **Publish**.\n\n- the person may not edit the job;\n- the building has no work order.\n\n<!-- note -->\n_Write here_';
  const out = render(md, {});
  assert.ok(out.includes('<ul><li>the person may not edit the job;</li><li>the building has no work order.</li></ul>'));
  assert.ok(!out.includes('<!--'));
});

test('runs as a plain browser script and exposes window.lsMarkdown', () => {
  const window = {};
  const ctx = vm.createContext({ window });
  vm.runInContext(fs.readFileSync(SRC, 'utf8'), ctx);
  assert.equal(typeof window.lsMarkdown.render, 'function');
  assert.equal(window.lsMarkdown.render('**a**', {}), '<p><strong>a</strong></p>');
});
