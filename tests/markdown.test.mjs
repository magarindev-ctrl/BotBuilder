import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderMarkdown, tokenizeCode } from '../src/markdown.js';

const dom = () => new JSDOM('<!doctype html><html><body><div id="c"></div></body></html>');

test('renderMarkdown builds pure DOM nodes without HTML injection and allows only http(s) links', () => {
  const d = dom();
  try {
    const host = d.window.document.getElementById('c');
    renderMarkdown(d.window.document, host, '# 제목\n\n<script>alert(1)</script> **굵게** {{getvar::hp}} [bad](javascript:alert(1)) [ok](https://example.com)');
    assert.equal(host.querySelectorAll('script').length, 0);
    assert.ok(host.textContent.includes('<script>alert(1)</script>'));
    assert.equal(host.querySelector('h1.bb-md-h1')?.textContent, '제목');
    assert.equal(host.querySelector('strong.bb-md-strong')?.textContent, '굵게');
    assert.equal(host.querySelector('span.bb-md-cbs')?.textContent, '{{getvar::hp}}');
    const links = [...host.querySelectorAll('a')];
    assert.equal(links.length, 1);
    assert.equal(links[0].getAttribute('href'), 'https://example.com');
    assert.equal(links[0].getAttribute('rel'), 'noopener noreferrer');
  } finally { d.window.close(); }
});

test('renderMarkdown creates syntax-highlighted code cards with gutter and copy callback', () => {
  const d = dom();
  try {
    const host = d.window.document.getElementById('c');
    const copied = [];
    renderMarkdown(d.window.document, host, '```lua\nfunction onStart(accessKey)\n  setChatVar(accessKey, "a", "1")\nend\n```', { onCopy: (code) => copied.push(code) });
    assert.equal(host.querySelector('.bb-code-lang')?.textContent, 'LUA');
    assert.equal(host.querySelector('.bb-code-lines')?.textContent, '3줄');
    assert.ok(host.querySelector('.bb-tok-kw'));
    assert.ok(host.querySelector('.bb-tok-fn'));
    host.querySelector('.bb-code-copy').click();
    assert.equal(copied.length, 1);
    assert.match(copied[0], /setChatVar/);
  } finally { d.window.close(); }
});

test('tokenizeCode skips highlighting on oversized blocks and renderMarkdown bounds deep quotes', () => {
  const huge = 'local x = 1\n'.repeat(3000);
  const toks = tokenizeCode(huge, 'lua');
  assert.equal(toks.length, 1);
  assert.equal(toks[0].type, 'plain');
  const d = dom();
  try {
    const host = d.window.document.getElementById('c');
    renderMarkdown(d.window.document, host, '> '.repeat(12) + 'deep text');
    assert.ok(host.querySelector('pre.bb-md-plain'));
  } finally { d.window.close(); }
});
