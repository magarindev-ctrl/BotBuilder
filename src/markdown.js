// SPDX-License-Identifier: GPL-3.0-only
// Zero-dependency, XSS-safe (pure DOM nodes, no innerHTML) Markdown & code editor renderer
// ported from RisuHelper v1.3.10 for BotBuilder assistant chat bubbles.

const MAX_MARKDOWN_CHARS = 100000;
const MAX_HIGHLIGHT_CHARS = 25000;
const MAX_QUOTE_DEPTH = 6;

const CALLOUT_META = {
  NOTE: { cls: 'note', label: 'ℹ️ 참고' },
  TIP: { cls: 'tip', label: '💡 팁' },
  IMPORTANT: { cls: 'important', label: '📌 중요' },
  WARNING: { cls: 'warning', label: '⚠️ 주의' },
  CAUTION: { cls: 'caution', label: '🚨 경고' },
};

const LUA_KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function',
  'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return',
  'then', 'true', 'until', 'while',
]);

const LUA_RISU_APIS = new Set([
  'onStart', 'onInput', 'onOutput', 'onButtonClick', 'listenEdit',
  'getChatVar', 'setChatVar', 'getGlobalVar', 'getChat', 'setChat',
  'getChatRole', 'setChatRole', 'getChatLength', 'getFullChat', 'setFullChat',
  'addChat', 'insertChat', 'removeChat', 'cutChat', 'getCharacterLastMessage',
  'getUserLastMessage', 'getName', 'setName', 'getDescription', 'setDescription',
  'getCharacterFirstMessage', 'setCharacterFirstMessage', 'getPersonaName',
  'getPersonaDescription', 'getAuthorsNote', 'getBackgroundEmbedding',
  'setBackgroundEmbedding', 'getLoreBooks', 'upsertLocalLoreBook', 'loadLoreBooks',
  'LLM', 'axLLM', 'simpleLLM', 'cbs', 'getTokens', 'sleep', 'reloadDisplay',
  'reloadChat', 'stopChat', 'log', 'alertNormal', 'alertError', 'alertInput',
  'alertSelect', 'alertConfirm', 'pairs', 'ipairs', 'tonumber', 'tostring',
  'string', 'table', 'math', 'json',
]);

const JS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally',
  'for', 'from', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new',
  'null', 'of', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'typeof', 'undefined', 'var', 'void', 'while', 'yield',
]);

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.appendChild(doc.createTextNode(String(text)));
  return node;
}

function normalizeLang(raw) {
  const l = String(raw || '').trim().toLowerCase();
  if (!l) return '';
  if (l === 'javascript' || l === 'mjs' || l === 'cjs') return 'js';
  if (l === 'typescript' || l === 'mts') return 'ts';
  if (l === 'regexp' || l === 're') return 'regex';
  if (l === 'htm' || l === 'xml' || l === 'svg') return 'html';
  if (l === 'markdown') return 'md';
  return l;
}

function isSafeHttpUrl(raw) {
  const str = String(raw || '').trim();
  if (!/^https?:\/\//i.test(str)) return false;
  try {
    const parsed = new URL(str);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const TOKENS_REGEX_RULES = [
  [/\\(?:[dDwWsSbBnrt0\\/.+*?^$()[\]{}|]|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2})/y, 'op'],
  [/\[(?:\\.|[^\]\\])*\]/y, 'str'],
  [/\{\d+(?:,\d*)?\}|[+*?]/y, 'num'],
  [/[()|]/y, 'kw'],
  [/[\^$]/y, 'fn'],
];

const TOKENS_HTML_RULES = [
  [/<!--[\s\S]*?-->/y, 'cmt'],
  [/\{\{[\s\S]*?\}\}/y, 'op'],
  [/<\/?[a-zA-Z][a-zA-Z0-9:-]*/y, 'fn'],
  [/\/?>/y, 'fn'],
  [/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y, 'str'],
  [/[a-zA-Z_:@-][a-zA-Z0-9_.:@-]*(?==)/y, 'kw'],
];

const TOKENS_CSS_RULES = [
  [/\/\*[\s\S]*?\*\//y, 'cmt'],
  [/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y, 'str'],
  [/@[a-zA-Z-]+/y, 'kw'],
  [/#[0-9a-fA-F]{3,8}\b/y, 'op'],
  [/[a-zA-Z-]+(?=\s*:)/y, 'fn'],
  [/-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|dvh|%|ms|s|deg)?\b/y, 'num'],
];

const TOKENS_LUA_RULES = [
  [/--\[\[[\s\S]*?(?:\]\]|$)/y, 'cmt'],
  [/--[^\n]*/y, 'cmt'],
  [/\[\[[\s\S]*?(?:\]\]|$)/y, 'str'],
  [/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y, 'str'],
  [/\{\{[\s\S]*?\}\}/y, 'op'],
  [/0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y, 'num'],
  [/[a-zA-Z_][a-zA-Z0-9_]*/y, (m) => (LUA_KEYWORDS.has(m) ? 'kw' : LUA_RISU_APIS.has(m) ? 'fn' : 'plain')],
];

const TOKENS_JSON_RULES = [
  [/<<<[A-Za-z0-9_./-]+>>>/y, 'op'],
  [/"(?:\\.|[^"\\])*"(?=\s*:)/y, 'fn'],
  [/"(?:\\.|[^"\\])*"/y, 'str'],
  [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y, 'num'],
  [/\b(?:true|false|null)\b/y, 'kw'],
];

const TOKENS_JS_RULES = [
  [/\/\*[\s\S]*?(?:\*\/|$)/y, 'cmt'],
  [/\/\/[^\n]*/y, 'cmt'],
  [/`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y, 'str'],
  [/0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y, 'num'],
  [/[a-zA-Z_$][a-zA-Z0-9_$]*/y, (m) => (JS_KEYWORDS.has(m) ? 'kw' : 'plain')],
];

const TOKENS_DEFAULT_RULES = [
  [/\{\{[\s\S]*?\}\}/y, 'op'],
  [/@@[a-zA-Z0-9_]+/y, 'kw'],
  [/"(?:\\.|[^"\\])*"/y, 'str'],
];

function scanRegexTokens(src, rules) {
  const tokens = [];
  let pos = 0;
  let plainBuf = '';
  const flushPlain = () => { if (plainBuf) { tokens.push({ type: 'plain', text: plainBuf }); plainBuf = ''; } };
  while (pos < src.length) {
    let matched = false;
    for (const [re, kind] of rules) {
      re.lastIndex = pos;
      const m = re.exec(src);
      if (m && m[0].length > 0) {
        const text = m[0];
        const type = typeof kind === 'function' ? kind(text) : kind;
        if (type === 'plain') plainBuf += text;
        else { flushPlain(); tokens.push({ type, text }); }
        pos += text.length;
        matched = true;
        break;
      }
    }
    if (!matched) { plainBuf += src[pos]; pos++; }
  }
  flushPlain();
  return tokens;
}

export function tokenizeCode(code, lang) {
  const src = String(code ?? '');
  const norm = normalizeLang(lang);
  if (!src) return [];
  if (src.length > MAX_HIGHLIGHT_CHARS) return [{ type: 'plain', text: src }];
  if (norm === 'diff') {
    const tokens = [];
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let type = 'plain';
      if (line.startsWith('@@')) type = 'kw';
      else if (line.startsWith('+++') || line.startsWith('---')) type = 'cmt';
      else if (line.startsWith('+')) type = 'add';
      else if (line.startsWith('-')) type = 'del';
      if (line) tokens.push({ type, text: line });
      if (i < lines.length - 1) tokens.push({ type: 'plain', text: '\n' });
    }
    return tokens;
  }
  if (norm === 'regex') return scanRegexTokens(src, TOKENS_REGEX_RULES);
  if (norm === 'html' || norm === 'svelte') return scanRegexTokens(src, TOKENS_HTML_RULES);
  if (norm === 'css') return scanRegexTokens(src, TOKENS_CSS_RULES);
  if (norm === 'lua') return scanRegexTokens(src, TOKENS_LUA_RULES);
  if (norm === 'json') return scanRegexTokens(src, TOKENS_JSON_RULES);
  if (norm === 'js' || norm === 'ts') return scanRegexTokens(src, TOKENS_JS_RULES);
  return scanRegexTokens(src, TOKENS_DEFAULT_RULES);
}

function renderCodeCard(doc, code, lang, { onCopy = undefined, meta = undefined } = {}) {
  const norm = normalizeLang(lang);
  const displayLang = (norm || 'text').toUpperCase();
  const card = el(doc, 'div', 'bb-code-card');
  const lines = String(code ?? '').split('\n');
  const showGutter = lines.length >= 2;

  const head = el(doc, 'div', 'bb-code-head');
  const metaWrap = el(doc, 'div', 'bb-code-meta');
  metaWrap.appendChild(el(doc, 'span', `bb-code-dot${norm ? ` lang-${norm}` : ''}`));
  metaWrap.appendChild(el(doc, 'span', `bb-code-lang${norm ? ` lang-${norm}` : ''}`, displayLang));
  if (meta) metaWrap.appendChild(el(doc, 'span', 'bb-code-file', meta));
  if (showGutter) metaWrap.appendChild(el(doc, 'span', 'bb-code-lines', `${lines.length}줄`));
  head.appendChild(metaWrap);

  if (typeof onCopy === 'function') {
    const copyBtn = el(doc, 'button', 'bb-code-copy', '복사');
    copyBtn.setAttribute('type', 'button');
    copyBtn.addEventListener('click', (e) => {
      if (e?.stopPropagation) e.stopPropagation();
      onCopy(code, copyBtn);
    });
    head.appendChild(copyBtn);
  }
  card.appendChild(head);

  const body = el(doc, 'div', showGutter ? 'bb-code-grid' : 'bb-code-single');
  if (showGutter) {
    const gutter = el(doc, 'div', 'bb-code-gutter');
    gutter.setAttribute('aria-hidden', 'true');
    gutter.appendChild(doc.createTextNode(lines.map((_, i) => String(i + 1)).join('\n')));
    body.appendChild(gutter);
  }
  const pre = el(doc, 'pre', 'bb-code-pre');
  const codeEl = el(doc, 'code', 'bb-code-content');
  for (const tok of tokenizeCode(code, norm)) {
    if (tok.type === 'plain') codeEl.appendChild(doc.createTextNode(tok.text));
    else codeEl.appendChild(el(doc, 'span', `bb-tok-${tok.type}`, tok.text));
  }
  pre.appendChild(codeEl);
  body.appendChild(pre);
  card.appendChild(body);
  return card;
}

const INLINE_TRIGGER_RE = /[\\`[{*_~]/g;
const INLINE_ESC_CHAR_RE = /[\\`*_{}[\]()#+\-.!~|>]/;
const INLINE_WORD_CHAR_RE = /[a-zA-Z0-9_]/;
const RE_TICKS_Y = /`+/y;
const RE_LINK_Y = /\[([^\]\n]{1,600})\]\(([^)\s\n]{1,2000})(?:\s+"[^"\n]{0,200}")?\)/y;
const RE_CBS_Y = /\{\{([^{}\n]{1,120})\}\}/y;
const RE_BOLD_ITALIC_Y = /\*\*\*([^*\n](?:[\s\S]*?[^*\n])?)\*\*\*/y;
const RE_BOLD_STAR_Y = /\*\*([^*\n](?:[\s\S]*?[^*\n])?)\*\*/y;
const RE_BOLD_UNDER_Y = /__([^_\n](?:[\s\S]*?[^_\n])?)__(?![a-zA-Z0-9_])/y;
const RE_STRIKE_Y = /~~([^~\n](?:[\s\S]*?[^~\n])?)~~/y;
const RE_ITALIC_STAR_Y = /\*([^*\n](?:[^*\n]*?[^*\n\s])?)\*/y;
const RE_ITALIC_UNDER_Y = /_([^_\n](?:[^_\n]*?[^_\n\s])?)_(?![a-zA-Z0-9_])/y;

export function renderInlineMarkdown(doc, parent, text) {
  const str = String(text ?? '');
  let pos = 0, buf = '';
  let nextLinkJoin = -2, nextCloseParen = -2, nextBoldItalic = -2, nextBoldStar = -2, nextBoldUnder = -2, nextStrike = -2, nextStar = -2, nextUnder = -2;
  let noCloseTickLens = null;
  const hasAhead = (cur, needle, from) => (cur === -1 ? -1 : cur >= from ? cur : str.indexOf(needle, from));
  const flush = () => { if (buf) { parent.appendChild(doc.createTextNode(buf)); buf = ''; } };

  while (pos < str.length) {
    const ch = str[pos];
    if (ch !== '\\' && ch !== '`' && ch !== '[' && ch !== '{' && ch !== '*' && ch !== '_' && ch !== '~') {
      INLINE_TRIGGER_RE.lastIndex = pos;
      const next = INLINE_TRIGGER_RE.exec(str);
      if (!next) { buf += str.slice(pos); break; }
      buf += str.slice(pos, next.index);
      pos = next.index;
      continue;
    }
    if (ch === '\\' && pos + 1 < str.length && INLINE_ESC_CHAR_RE.test(str[pos + 1])) { buf += str[pos + 1]; pos += 2; continue; }
    if (ch === '`') {
      RE_TICKS_Y.lastIndex = pos;
      const tickMatch = RE_TICKS_Y.exec(str);
      if (tickMatch) {
        const ticks = tickMatch[0];
        if (!noCloseTickLens || !noCloseTickLens.has(ticks.length)) {
          const closeIdx = str.indexOf(ticks, pos + ticks.length);
          if (closeIdx !== -1) {
            flush();
            parent.appendChild(el(doc, 'code', 'bb-md-code', str.slice(pos + ticks.length, closeIdx).trim()));
            pos = closeIdx + ticks.length;
            continue;
          }
          if (!noCloseTickLens) noCloseTickLens = new Set();
          noCloseTickLens.add(ticks.length);
        }
        buf += ticks; pos += ticks.length; continue;
      }
    }
    if (ch === '[') {
      nextLinkJoin = hasAhead(nextLinkJoin, '](', pos + 1);
      if (nextLinkJoin !== -1 && nextLinkJoin - pos <= 601) {
        nextCloseParen = hasAhead(nextCloseParen, ')', nextLinkJoin + 2);
        if (nextCloseParen !== -1 && nextCloseParen - nextLinkJoin <= 2205) {
          RE_LINK_Y.lastIndex = pos;
          const m = RE_LINK_Y.exec(str);
          if (m) {
            flush();
            if (isSafeHttpUrl(m[2])) {
              const a = el(doc, 'a', 'bb-md-link');
              a.setAttribute('href', m[2]);
              a.setAttribute('target', '_blank');
              a.setAttribute('rel', 'noopener noreferrer');
              renderInlineMarkdown(doc, a, m[1]);
              parent.appendChild(a);
            } else renderInlineMarkdown(doc, parent, m[1]);
            pos += m[0].length;
            continue;
          }
        }
      }
    }
    if (ch === '{' && str[pos + 1] === '{') {
      RE_CBS_Y.lastIndex = pos;
      const m = RE_CBS_Y.exec(str);
      if (m) { flush(); parent.appendChild(el(doc, 'span', 'bb-md-cbs', m[0])); pos += m[0].length; continue; }
    }
    if (ch === '*' && str[pos + 1] === '*' && str[pos + 2] === '*') {
      nextBoldItalic = hasAhead(nextBoldItalic, '***', pos + 3);
      if (nextBoldItalic !== -1) {
        RE_BOLD_ITALIC_Y.lastIndex = pos;
        const m = RE_BOLD_ITALIC_Y.exec(str);
        if (m) { flush(); const strong = el(doc, 'strong', 'bb-md-strong'); const em = el(doc, 'em', 'bb-md-em'); renderInlineMarkdown(doc, em, m[1]); strong.appendChild(em); parent.appendChild(strong); pos += m[0].length; continue; }
      }
    }
    if (ch === '*' && str[pos + 1] === '*') {
      nextBoldStar = hasAhead(nextBoldStar, '**', pos + 2);
      if (nextBoldStar !== -1) {
        RE_BOLD_STAR_Y.lastIndex = pos;
        const m = RE_BOLD_STAR_Y.exec(str);
        if (m) { flush(); const strong = el(doc, 'strong', 'bb-md-strong'); renderInlineMarkdown(doc, strong, m[1]); parent.appendChild(strong); pos += m[0].length; continue; }
      }
    }
    if (ch === '_' && str[pos + 1] === '_' && (pos === 0 || !INLINE_WORD_CHAR_RE.test(str[pos - 1]))) {
      nextBoldUnder = hasAhead(nextBoldUnder, '__', pos + 2);
      if (nextBoldUnder !== -1) {
        RE_BOLD_UNDER_Y.lastIndex = pos;
        const m = RE_BOLD_UNDER_Y.exec(str);
        if (m) { flush(); const strong = el(doc, 'strong', 'bb-md-strong'); renderInlineMarkdown(doc, strong, m[1]); parent.appendChild(strong); pos += m[0].length; continue; }
      }
    }
    if (ch === '~' && str[pos + 1] === '~') {
      nextStrike = hasAhead(nextStrike, '~~', pos + 2);
      if (nextStrike !== -1) {
        RE_STRIKE_Y.lastIndex = pos;
        const m = RE_STRIKE_Y.exec(str);
        if (m) { flush(); const del = el(doc, 'del', 'bb-md-del'); renderInlineMarkdown(doc, del, m[1]); parent.appendChild(del); pos += m[0].length; continue; }
      }
    }
    if (ch === '*' && str[pos + 1] !== '*' && str[pos + 1] !== ' ') {
      nextStar = hasAhead(nextStar, '*', pos + 1);
      if (nextStar !== -1) {
        RE_ITALIC_STAR_Y.lastIndex = pos;
        const m = RE_ITALIC_STAR_Y.exec(str);
        if (m) { flush(); const em = el(doc, 'em', 'bb-md-em'); renderInlineMarkdown(doc, em, m[1]); parent.appendChild(em); pos += m[0].length; continue; }
      }
    }
    if (ch === '_' && str[pos + 1] !== '_' && str[pos + 1] !== ' ' && (pos === 0 || !INLINE_WORD_CHAR_RE.test(str[pos - 1]))) {
      nextUnder = hasAhead(nextUnder, '_', pos + 1);
      if (nextUnder !== -1) {
        RE_ITALIC_UNDER_Y.lastIndex = pos;
        const m = RE_ITALIC_UNDER_Y.exec(str);
        if (m) { flush(); const em = el(doc, 'em', 'bb-md-em'); renderInlineMarkdown(doc, em, m[1]); parent.appendChild(em); pos += m[0].length; continue; }
      }
    }
    buf += ch;
    pos++;
  }
  flush();
}

function splitTableRow(line) {
  let trimmed = String(line || '').trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') { cur += '|'; i++; }
    else if (trimmed[i] === '|') { cells.push(cur.trim()); cur = ''; }
    else cur += trimmed[i];
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(line) {
  if (!line || !line.includes('-')) return false;
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlignments(sepLine) {
  return splitTableRow(sepLine).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'));
}

function matchFenceOpen(line) {
  const m = String(line || '').match(/^[ \t]*(`{3,}|~{3,})([^\n]*)$/);
  if (!m) return null;
  const fenceChar = m[1][0];
  const info = m[2].trim();
  if (fenceChar === '`' && info.includes('`')) return null;
  const parts = info ? info.split(/\s+/) : [];
  const langParts = (parts[0] || '').split(':');
  const lang = /^[a-zA-Z0-9_+-]+$/.test(langParts[0]) ? langParts[0] : '';
  const colonMeta = langParts.length > 1 ? langParts.slice(1).join(':') : '';
  const restMeta = parts.slice(1).join(' ');
  const meta = [colonMeta, restMeta].filter(Boolean).join(' ').replace(/^title=["']?([^"']+)["']?$/i, '$1');
  return { fenceChar, fenceLen: m[1].length, lang, meta };
}

function isBlockBoundary(lines, i) {
  const line = lines[i];
  if (!line || !line.trim()) return true;
  if (matchFenceOpen(line)) return true;
  if (/^[ \t]*#{1,6}\s+/.test(line)) return true;
  if (/^[ \t]*([-*_])(?:\s*\1){2,}[ \t]*$/.test(line)) return true;
  if (/^[ \t]*>\s?/.test(line)) return true;
  if (/^[ \t]*(?:[-*+]|\d+\.)\s+/.test(line)) return true;
  if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) return true;
  return false;
}

function buildListItem(doc, rawItemText) {
  const li = el(doc, 'li', 'bb-md-li');
  const taskMatch = rawItemText.match(/^\[([ xX])\]\s+(.*)$/);
  if (taskMatch) {
    const done = taskMatch[1].toLowerCase() === 'x';
    li.className = `bb-md-li task${done ? ' done' : ''}`;
    li.appendChild(el(doc, 'span', `bb-md-check${done ? ' done' : ''}`, done ? '✓' : ''));
    const span = el(doc, 'span', 'bb-md-task-text');
    renderInlineMarkdown(doc, span, taskMatch[2]);
    li.appendChild(span);
  } else {
    renderInlineMarkdown(doc, li, rawItemText);
  }
  return li;
}

function renderBlocks(doc, container, rawText, options, depth) {
  const normalized = String(rawText ?? '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return;
  if (depth > MAX_QUOTE_DEPTH || normalized.length > MAX_MARKDOWN_CHARS) {
    container.appendChild(el(doc, 'pre', 'bb-md-plain', normalized));
    return;
  }
  const root = el(doc, 'div', 'bb-md');
  const lines = normalized.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fenceOpen = matchFenceOpen(line);
    if (fenceOpen) {
      const { fenceChar, fenceLen, lang, meta } = fenceOpen;
      const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${fenceLen},}[ \\t]*$`);
      const codeLines = [];
      i++;
      while (i < lines.length && !closeRe.test(lines[i])) { codeLines.push(lines[i]); i++; }
      if (i < lines.length && closeRe.test(lines[i])) i++;
      root.appendChild(renderCodeCard(doc, codeLines.join('\n'), lang, { ...options, meta }));
      continue;
    }

    const heading = line.match(/^[ \t]*(#{1,6})\s+(.+?)(?:[ \t]+#+[ \t]*)?$/);
    if (heading) {
      const level = heading[1].length;
      const hEl = el(doc, `h${level}`, `bb-md-h${level}`);
      renderInlineMarkdown(doc, hEl, heading[2].trim());
      root.appendChild(hEl);
      i++;
      continue;
    }

    if (/^[ \t]*([-*_])(?:\s*\1){2,}[ \t]*$/.test(line)) {
      root.appendChild(el(doc, 'hr', 'bb-md-hr'));
      i++;
      continue;
    }

    if (/^[ \t]*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^[ \t]*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^[ \t]*>\s?/, ''));
        i++;
      }
      const calloutMatch = quoteLines[0]?.trim().match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i);
      if (calloutMatch) {
        const meta = CALLOUT_META[calloutMatch[1].toUpperCase()] || CALLOUT_META.NOTE;
        const box = el(doc, 'div', `bb-md-callout callout-${meta.cls}`);
        box.appendChild(el(doc, 'div', 'bb-md-callout-title', meta.label));
        const bodyText = quoteLines.slice(1).join('\n').trim();
        if (bodyText) renderBlocks(doc, box, bodyText, options, depth + 1);
        root.appendChild(box);
      } else {
        const bq = el(doc, 'blockquote', 'bb-md-quote');
        renderBlocks(doc, bq, quoteLines.join('\n'), options, depth + 1);
        root.appendChild(bq);
      }
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = parseTableAlignments(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(splitTableRow(lines[i])); i++; }
      const wrap = el(doc, 'div', 'bb-md-table-wrap');
      const table = el(doc, 'table', 'bb-md-table');
      const thead = el(doc, 'thead');
      const headTr = el(doc, 'tr');
      headers.forEach((cell, idx) => {
        const th = el(doc, 'th');
        if (aligns[idx] && aligns[idx] !== 'left') th.setAttribute('style', `text-align:${aligns[idx]};`);
        renderInlineMarkdown(doc, th, cell);
        headTr.appendChild(th);
      });
      thead.appendChild(headTr);
      table.appendChild(thead);
      if (rows.length > 0) {
        const tbody = el(doc, 'tbody');
        for (const r of rows) {
          const tr = el(doc, 'tr');
          for (let c = 0; c < headers.length; c++) {
            const td = el(doc, 'td');
            if (aligns[c] && aligns[c] !== 'left') td.setAttribute('style', `text-align:${aligns[c]};`);
            renderInlineMarkdown(doc, td, r[c] ?? '');
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        table.appendChild(tbody);
      }
      wrap.appendChild(table);
      root.appendChild(wrap);
      continue;
    }

    const listMatch = line.match(/^([ \t]*)(?:([-*+])|(\d+)\.)\s+(.*)$/);
    if (listMatch) {
      const baseIndent = listMatch[1].length;
      const isOrdered = Boolean(listMatch[3]);
      const listEl = el(doc, isOrdered ? 'ol' : 'ul', `bb-md-list${isOrdered ? ' ordered' : ''}`);
      if (isOrdered && listMatch[3] !== '1') listEl.setAttribute('start', String(Number(listMatch[3])));
      let lastLi = null;
      while (i < lines.length) {
        const m = lines[i].match(/^([ \t]*)(?:([-*+])|(\d+)\.)\s+(.*)$/);
        if (!m) break;
        const indent = m[1].length;
        const itemOrdered = Boolean(m[3]);
        if (indent <= baseIndent && itemOrdered !== isOrdered) break;
        if (indent > baseIndent && lastLi) {
          let subList = lastLi._bbSubList;
          if (!subList) {
            subList = el(doc, itemOrdered ? 'ol' : 'ul', `bb-md-list nested${itemOrdered ? ' ordered' : ''}`);
            if (itemOrdered && m[3] !== '1') subList.setAttribute('start', String(Number(m[3])));
            lastLi.appendChild(subList);
            lastLi._bbSubList = subList;
          }
          subList.appendChild(buildListItem(doc, m[4]));
        } else {
          const li = buildListItem(doc, m[4]);
          listEl.appendChild(li);
          lastLi = li;
        }
        i++;
      }
      root.appendChild(listEl);
      continue;
    }

    const paraLines = [];
    while (i < lines.length && !isBlockBoundary(lines, i)) { paraLines.push(lines[i]); i++; }
    if (paraLines.length > 0) {
      const p = el(doc, 'p', 'bb-md-p');
      paraLines.forEach((pLine, idx) => {
        if (idx > 0) p.appendChild(doc.createElement('br'));
        renderInlineMarkdown(doc, p, pLine);
      });
      root.appendChild(p);
    } else i++;
  }
  container.appendChild(root);
}

/**
 * Renders full block + inline Markdown safely into `container` using DOM nodes only.
 */
export function renderMarkdown(doc, container, rawText, options = {}) {
  renderBlocks(doc, container, rawText, options, 0);
}
