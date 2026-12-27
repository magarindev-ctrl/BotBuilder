// Pure leaf module for RisuHelper-grade fenced proposal/plan blocks.
// Zero internal imports; zero regex lookbehind literals (Safari < 16.4 compatible).

export const MAX_PROPOSAL_BLOCKS = 100;
export const MAX_EDITS_PER_BLOCK = 100;

const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const RAW_SECTION_RE = /^[ \t]*<<<\s*(BEFORE|AFTER|CONTENT|TEXT|CODE|IN|OUT|END)\s*>>>[ \t]*$/;
const OPEN_FENCE_RE = /^([ \t]*)(`{3,})[ \t]*(botbuilder-proposal|bb-proposal|botbuilder-plan|bb-plan)(?:[ \t]+([^\r\n]*))?[ \t]*$/i;
const PLAIN_OPEN_FENCE_RE = /^([ \t]*)(`{3,})[ \t]*([^\s`]*)/;
const CLOSE_FENCE_RE = /^[ \t]*(`{3,})[ \t]*$/;

const SUPPORTED_TASKS = new Set(['description', 'greeting', 'lorebook', 'regex', 'lua', 'choiceGreeting']);
const DESC_STR_FIELDS = [
  'personality', 'scenario', 'additionalText', 'systemPrompt', 'replaceGlobalNote',
  'postHistoryInstructions', 'exampleMessage', 'creatorNotes', 'nickname', 'customModuleToggle',
];
const DESC_ALLOWED_FIELDS = new Set(['text', 'desc', ...DESC_STR_FIELDS, 'tags', 'depth_prompt']);
const LORE_ENTRY_KEYS = ['comment', 'key', 'secondkey', 'content', 'insertorder', 'mode', 'alwaysActive', 'selective', 'useRegex', 'activationPercent', 'caseSensitive'];
const REGEX_RULE_KEYS = ['comment', 'in', 'out', 'flag', 'ableFlag', 'type'];

const ALLOWED_HEADER_KEYS = {
  description: new Set(['task', 'field', 'text', 'tags', 'depth_prompt', 'depth', 'role', ...DESC_STR_FIELDS]),
  greeting: new Set(['task', 'field', 'ref', 'op', 'text', 'alternateGreetings', 'remove']),
  lorebook: new Set(['task', 'op', 'ref', 'field', 'entry', 'upsert', 'remove', ...LORE_ENTRY_KEYS]),
  regex: new Set(['task', 'op', 'ref', 'field', 'rule', 'upsert', 'remove', 'backgroundHTML', ...REGEX_RULE_KEYS]),
  lua: new Set(['task', 'op', 'ref', 'field', 'comment', 'code', 'scripts', 'removeScripts', 'variables', 'removeVariables']),
  choiceGreeting: new Set(['task', 'text', 'choices', 'scripts', 'variables', 'regex']),
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const deepClone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function assertArray(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label}: 배열이 필요합니다.`);
}

function assertStringArray(value, label) {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${label}: 문자열 배열이 필요합니다.`);
  }
}

function assertPlainObject(value, label) {
  if (!isPlainObject(value)) throw new Error(`${label}: 객체가 필요합니다.`);
}

export function stripLeadingOocHeading(text, { allowEmpty = false } = {}) {
  const trimmed = String(text ?? '').trim();
  const stripped = trimmed.replace(/^(?:#{1,3}\s*OOC(?:\s+Response)?|\[OOC\])[ \t]*(?:\r?\n+|$)/i, '').trim();
  return allowEmpty ? stripped : (stripped || trimmed);
}

export function checkSafeTree(value, label = '응답') {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) checkSafeTree(item, label);
    return;
  }
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) throw new Error(`${label}: 허용하지 않는 키: ${key}`);
    checkSafeTree(value[key], label);
  }
}

function normalizeKind(rawKind) {
  return rawKind.toLowerCase().endsWith('plan') ? 'plan' : 'proposal';
}

function hasUpcomingEndBeforeNextOpener(lines, startIndex) {
  for (let j = startIndex; j < lines.length; j++) {
    const line = lines[j];
    const sec = RAW_SECTION_RE.exec(line);
    if (sec && sec[1] === 'END') return true;
    if (OPEN_FENCE_RE.test(line)) return false;
  }
  return false;
}

export function extractFencedProposalBlocks(rawText) {
  const lines = String(rawText ?? '').split(/\r?\n/);
  const proseLines = [];
  const proposalBlocks = [];
  const planBlocks = [];
  let unclosedKind = null;
  let inBlock = null;
  let inPlainFenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (inBlock) {
      const nextOpen = OPEN_FENCE_RE.exec(line);
      if (nextOpen && (inBlock.sawEnd || nextOpen[2].length >= inBlock.fenceLen)) {
        unclosedKind = inBlock.kind;
        inBlock = null;
        break;
      }
      const closeMatch = CLOSE_FENCE_RE.exec(line);
      if (closeMatch && closeMatch[1].length >= inBlock.fenceLen) {
        if (inBlock.sawRawSection && !inBlock.sawEnd && hasUpcomingEndBeforeNextOpener(lines, i + 1)) {
          inBlock.lines.push(line);
          continue;
        }
        const body = inBlock.lines.join('\n');
        if (inBlock.kind === 'plan') planBlocks.push(body);
        else proposalBlocks.push(body);
        inBlock = null;
        continue;
      }
      const secMatch = RAW_SECTION_RE.exec(line);
      if (secMatch) {
        if (secMatch[1] === 'END') inBlock.sawEnd = true;
        else inBlock.sawRawSection = true;
      }
      inBlock.lines.push(line);
      continue;
    }

    if (inPlainFenceLen > 0) {
      proseLines.push(line);
      const closeMatch = CLOSE_FENCE_RE.exec(line);
      if (closeMatch && closeMatch[1].length >= inPlainFenceLen) inPlainFenceLen = 0;
      continue;
    }

    const openMatch = OPEN_FENCE_RE.exec(line);
    if (openMatch) {
      const fenceLen = openMatch[2].length;
      const kind = normalizeKind(openMatch[3]);
      const tail = openMatch[4] ?? '';
      if (tail) {
        const inlineClose = new RegExp('^([\\s\\S]*?)(`{' + fenceLen + ',})[ \\t]*$').exec(tail);
        if (inlineClose) {
          const inlineBody = inlineClose[1].trim();
          if (kind === 'plan') planBlocks.push(inlineBody);
          else proposalBlocks.push(inlineBody);
          continue;
        }
        // Reject malformed trailing text on an opening fence by keeping it inside the block header (so parser reports it).
        inBlock = { kind, fenceLen, lines: [tail], sawRawSection: false, sawEnd: false };
        continue;
      }
      inBlock = { kind, fenceLen, lines: [], sawRawSection: false, sawEnd: false };
      continue;
    }

    const plainOpen = PLAIN_OPEN_FENCE_RE.exec(line);
    if (plainOpen) {
      const fenceLen = plainOpen[2].length;
      const after = line.slice(plainOpen[0].length);
      const sameLineClose = new RegExp('`{' + fenceLen + ',}[ \\t]*$').test(after);
      if (!sameLineClose) inPlainFenceLen = fenceLen;
    }
    proseLines.push(line);
  }

  if (inBlock) unclosedKind = inBlock.kind;
  const prose = proseLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { prose, proposalBlocks, planBlocks, unclosedKind };
}

export function extractFencedJsonSpans(rawText) {
  const src = String(rawText ?? '');
  const spans = [];
  let fenceLen = 0;
  let collect = false;
  let bodyStart = 0;
  let offset = 0;

  while (offset <= src.length) {
    const nl = src.indexOf('\n', offset);
    const lineEnd = nl < 0 ? src.length : nl;
    const rawLine = src.slice(offset, lineEnd);
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const nextOffset = nl < 0 ? src.length + 1 : nl + 1;

    if (fenceLen > 0) {
      const closeMatch = CLOSE_FENCE_RE.exec(line);
      if (closeMatch && closeMatch[1].length >= fenceLen) {
        if (collect) {
          const end = offset > 0 && src[offset - 1] === '\n'
            ? (offset > 1 && src[offset - 2] === '\r' ? offset - 2 : offset - 1)
            : offset;
          const body = src.slice(bodyStart, end).trim();
          if (body) spans.push({ body, start: bodyStart, end });
        }
        fenceLen = 0;
        collect = false;
      }
    } else {
      const openMatch = PLAIN_OPEN_FENCE_RE.exec(line);
      if (openMatch) {
        const len = openMatch[2].length;
        const label = (openMatch[3] ?? '').toLowerCase();
        const rest = line.slice(openMatch[0].length);
        if (label === '' || label === 'json') {
          const inlineClose = new RegExp('^([\\s\\S]*?)(`{' + len + ',})[ \\t]*$').exec(rest);
          if (inlineClose) {
            const body = inlineClose[1].trim();
            if (body) {
              const start = offset + openMatch[0].length;
              spans.push({ body, start, end: start + inlineClose[1].length });
            }
          } else {
            fenceLen = len;
            collect = !rest.trim();
            bodyStart = nextOffset;
          }
        } else {
          const inlineClose = new RegExp('`{' + len + ',}[ \\t]*$').test(rest);
          if (!inlineClose) { fenceLen = len; collect = false; }
        }
      }
    }
    offset = nextOffset;
  }
  return spans;
}

export function extractFencedJsonBlocks(rawText) {
  return extractFencedJsonSpans(rawText).map((s) => s.body);
}

function parseJsonWithRepair(text, repairJson, repairs) {
  try {
    return JSON.parse(text);
  } catch (origErr) {
    if (typeof repairJson !== 'function') throw origErr;
    const fixed = repairJson(text);
    if (!fixed) throw origErr;
    const parsed = JSON.parse(fixed.text);
    if (Array.isArray(fixed.fixes) && fixed.fixes.length) repairs.push(...fixed.fixes);
    return parsed;
  }
}

export function parseProposalBlockBody(rawBody, defaultTask = null, { repairJson } = {}) {
  const lines = String(rawBody ?? '').split(/\r?\n/);
  let firstSecIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (RAW_SECTION_RE.test(lines[i])) { firstSecIdx = i; break; }
  }
  const headerText = (firstSecIdx >= 0 ? lines.slice(0, firstSecIdx) : lines).join('\n').trim();
  const repairs = [];
  if (!headerText) throw new Error('제안 블록 헤더 JSON이 비어 있습니다.');
  let header;
  try {
    header = parseJsonWithRepair(headerText, repairJson, repairs);
  } catch (err) {
    throw new Error('제안 블록 헤더 JSON 문법 오류: ' + err.message);
  }
  if (!isPlainObject(header)) {
    throw new Error('제안 블록 헤더는 JSON 객체여야 합니다.');
  }
  checkSafeTree(header, '제안 블록 헤더');

  const sections = {};
  if (firstSecIdx >= 0) {
    let activeTag = null;
    let sawEnd = false;
    let buf = [];
    const flush = () => {
      if (!activeTag) return;
      if (Object.hasOwn(sections, activeTag)) throw new Error(`중복 섹션 태그: <<<${activeTag}>>>`);
      sections[activeTag] = buf.join('\n');
      activeTag = null;
      buf = [];
    };
    for (let i = firstSecIdx; i < lines.length; i++) {
      const line = lines[i];
      if (sawEnd) {
        if (line.trim()) throw new Error('<<<END>>> 뒤에 예상하지 못한 내용이 있습니다: ' + line.trim().slice(0, 40));
        continue;
      }
      const m = RAW_SECTION_RE.exec(line);
      if (m) {
        const tag = m[1];
        if (tag === 'END') { flush(); sawEnd = true; continue; }
        flush();
        activeTag = tag;
        buf = [];
        continue;
      }
      if (activeTag) buf.push(line);
      else if (line.trim()) throw new Error('섹션 태그 바깥에 예상하지 못한 내용이 있습니다: ' + line.trim().slice(0, 40));
    }
    flush();
  }

  const contribution = headerToContribution(header, sections, defaultTask);
  return { ...contribution, repairs };
}

function assertAllowedKeys(header, allowed, task) {
  for (const key of Object.keys(header)) {
    if (key === 'translatorNote') throw new Error('허용하지 않는 필드: translatorNote');
    if (!allowed.has(key)) throw new Error(`${task} 제안 블록에서 허용하지 않는 필드: ${key}`);
  }
}

function hasAny(obj, keys) {
  return keys.some((k) => Object.hasOwn(obj, k));
}

function checkEditsCount(value) {
  if (isPlainObject(value) && Array.isArray(value.edits) && value.edits.length > MAX_EDITS_PER_BLOCK) {
    throw new Error(`한 필드의 부분편집(edits)은 최대 ${MAX_EDITS_PER_BLOCK}개까지 가능합니다.`);
  }
}

export function headerToContribution(header, sections = {}, defaultTask = null) {
  checkSafeTree(header, '제안 블록');
  if (Object.hasOwn(header, 'translatorNote')) throw new Error('허용하지 않는 필드: translatorNote');
  const task = header.task ?? defaultTask;
  if (!SUPPORTED_TASKS.has(task)) {
    throw new Error(task === 'workshop' ? '제안 블록의 task는 workshop이 될 수 없습니다.' : `지원하지 않는 제안 블록 task: ${String(task)}`);
  }
  assertAllowedKeys(header, ALLOWED_HEADER_KEYS[task], task);

  if (Object.hasOwn(header, 'op')) {
    const allowedOps = task === 'lua' ? ['upsert', 'remove', 'removeScript'] : ['upsert', 'remove'];
    if (!allowedOps.includes(header.op)) throw new Error(`${task}에서 허용하지 않는 op: ${String(header.op)}`);
  }
  if (task !== 'regex' && hasAny(sections, ['IN', 'OUT'])) {
    throw new Error('<<<IN>>>/<<<OUT>>> 섹션은 regex 작업에서만 사용할 수 있습니다.');
  }

  const rawAliasCount = ['CONTENT', 'TEXT', 'CODE'].filter((k) => Object.hasOwn(sections, k)).length;
  if (rawAliasCount > 1) throw new Error('원문 섹션(CONTENT/TEXT/CODE)은 하나만 사용할 수 있습니다.');
  const hasBefore = Object.hasOwn(sections, 'BEFORE');
  const hasAfter = Object.hasOwn(sections, 'AFTER');
  if (hasBefore !== hasAfter) throw new Error('<<<BEFORE>>>와 <<<AFTER>>>는 반드시 함께 사용해야 합니다.');
  const hasPatch = hasBefore && hasAfter;
  const hasRawContent = rawAliasCount === 1;
  if (hasPatch && hasRawContent) throw new Error('<<<CONTENT>>>/<<<TEXT>>>/<<<CODE>>>와 <<<BEFORE>>>/<<<AFTER>>>는 함께 사용할 수 없습니다.');

  if ((header.op === 'remove' || header.op === 'removeScript') && (hasPatch || hasRawContent || hasAny(sections, ['IN', 'OUT']))) {
    throw new Error('삭제(op: remove) 블록에는 원문 섹션이나 BEFORE/AFTER를 함께 지정할 수 없습니다.');
  }

  const rawBody = sections.CONTENT ?? sections.TEXT ?? sections.CODE;
  const patchVal = () => ({ edits: [{ before: sections.BEFORE, after: sections.AFTER }] });

  if (task === 'description') {
    const hasExplicitField = Object.hasOwn(header, 'field');
    const field = header.field ?? 'text';
    if (!DESC_ALLOWED_FIELDS.has(field)) throw new Error(`description에서 허용하지 않는 field: ${field}`);
    const mapped = field === 'desc' ? 'text' : field;
    const data = {};
    for (const k of DESC_STR_FIELDS) if (Object.hasOwn(header, k)) data[k] = deepClone(header[k]);
    if (Object.hasOwn(header, 'tags')) data.tags = deepClone(header.tags);
    if (Object.hasOwn(header, 'depth_prompt')) {
      assertPlainObject(header.depth_prompt, 'depth_prompt');
      data.depth_prompt = deepClone(header.depth_prompt);
    }
    if (mapped === 'depth_prompt') {
      const dp = { ...(data.depth_prompt ?? {}) };
      if (Object.hasOwn(header, 'depth')) dp.depth = header.depth;
      if (Object.hasOwn(header, 'role')) dp.role = header.role;
      if (hasPatch || hasRawContent) {
        if (Object.hasOwn(dp, 'prompt') || Object.hasOwn(header, 'text')) {
          throw new Error('depth_prompt.prompt가 헤더와 원문 섹션에 중복 지정되었습니다.');
        }
        dp.prompt = hasPatch ? patchVal() : rawBody;
      } else if (hasExplicitField && Object.hasOwn(header, 'text')) {
        if (Object.hasOwn(dp, 'prompt')) throw new Error('description: field(depth_prompt)와 text 필드가 충돌합니다.');
        dp.prompt = deepClone(header.text);
      }
      data.depth_prompt = dp;
    } else if (hasPatch) {
      if (mapped === 'tags') throw new Error('tags 필드에는 BEFORE/AFTER 부분편집을 사용할 수 없습니다.');
      if (Object.hasOwn(header, mapped) || (mapped !== 'text' && Object.hasOwn(header, 'text'))) {
        throw new Error(`description: ${mapped} 값이 헤더와 BEFORE/AFTER에 중복 지정되었습니다.`);
      }
      data[mapped] = patchVal();
    } else if (hasRawContent) {
      if (mapped === 'tags') throw new Error('tags 필드에는 원문 블록을 사용할 수 없습니다.');
      if (Object.hasOwn(header, mapped) || (mapped !== 'text' && Object.hasOwn(header, 'text'))) {
        throw new Error(`description: ${mapped} 값이 헤더와 원문 섹션에 중복 지정되었습니다.`);
      }
      data[mapped] = rawBody;
    } else if (Object.hasOwn(header, 'text')) {
      if (hasExplicitField && mapped !== 'text') {
        if (mapped === 'tags' || Object.hasOwn(header, mapped)) {
          throw new Error(`description: field(${field})와 text 필드가 충돌합니다.`);
        }
        data[mapped] = deepClone(header.text);
      } else {
        data.text = deepClone(header.text);
      }
    }
    if (hasExplicitField && !hasPatch && !hasRawContent && !Object.hasOwn(data, mapped) && Object.keys(data).length > 0) {
      throw new Error(`description: field(${field})와 지정한 필드가 충돌합니다.`);
    }
    if (!Object.keys(data).length) throw new Error('description 제안 블록에 변경할 필드가 없습니다.');
    return { task, data };
  }

  if (task === 'greeting') {
    if (Object.hasOwn(header, 'remove')) assertStringArray(header.remove, 'remove');
    if (Object.hasOwn(header, 'alternateGreetings')) {
      assertPlainObject(header.alternateGreetings, 'alternateGreetings');
      for (const k of Object.keys(header.alternateGreetings)) {
        if (k !== 'upsert' && k !== 'remove') throw new Error(`alternateGreetings에서 허용하지 않는 필드: ${k}`);
      }
      if (Object.hasOwn(header.alternateGreetings, 'upsert')) assertArray(header.alternateGreetings.upsert, 'alternateGreetings.upsert');
      if (Object.hasOwn(header.alternateGreetings, 'remove')) assertStringArray(header.alternateGreetings.remove, 'alternateGreetings.remove');
    }
    const rawField = header.field;
    const isPrimaryExplicit = rawField === 'text' || rawField === 'firstMessage';
    if (rawField !== undefined && !isPrimaryExplicit && rawField !== 'alternateGreetings') {
      throw new Error(`greeting에서 허용하지 않는 field: ${rawField}`);
    }
    if (isPrimaryExplicit) {
      if (header.op === 'remove' || (Array.isArray(header.remove) && header.remove.length > 0) || Object.hasOwn(header, 'alternateGreetings') || (Object.hasOwn(header, 'ref') && header.ref !== null)) {
        throw new Error(`greeting: field(${rawField})에는 대체 인사말 옵션이나 삭제 지정을 함께 쓸 수 없습니다.`);
      }
      if ((hasPatch || hasRawContent) && Object.hasOwn(header, 'text')) {
        throw new Error('greeting: text 값이 헤더와 원문 섹션에 중복 지정되었습니다.');
      }
      if (hasPatch) return { task, data: { text: patchVal() } };
      if (hasRawContent) return { task, data: { text: rawBody } };
      if (Object.hasOwn(header, 'text')) return { task, data: { text: deepClone(header.text) } };
      throw new Error('greeting 제안 블록에 변경할 본문이 없습니다.');
    }

    const hasNonEmptyRemove = Array.isArray(header.remove) && header.remove.length > 0;
    const isAlt = rawField === 'alternateGreetings' || Object.hasOwn(header, 'ref') || Object.hasOwn(header, 'alternateGreetings') || header.op === 'remove' || hasNonEmptyRemove;
    if (isAlt) {
      if (Object.hasOwn(header, 'alternateGreetings')) {
        if (hasPatch || hasRawContent || Object.hasOwn(header, 'ref') || header.op === 'remove' || Object.hasOwn(header, 'remove')) {
          throw new Error('alternateGreetings 객체와 단건 옵션·원문 섹션을 함께 지정할 수 없습니다.');
        }
        const data = {
          alternateGreetings: {
            upsert: deepClone(header.alternateGreetings.upsert ?? []),
            remove: deepClone(header.alternateGreetings.remove ?? []),
          },
        };
        if (Object.hasOwn(header, 'text')) {
          if (rawField === 'alternateGreetings') throw new Error('greeting: field(alternateGreetings)에는 text를 함께 지정할 수 없습니다.');
          data.text = deepClone(header.text);
        }
        return { task, data };
      }
      if (header.op === 'remove') {
        if (Object.hasOwn(header, 'text')) throw new Error('삭제(op: remove) 블록에는 text를 함께 지정할 수 없습니다.');
        if (header.ref === null) throw new Error('삭제할 대체 인사말 ref는 null일 수 없습니다.');
        const remove = Array.isArray(header.remove) ? header.remove.slice() : [];
        if (header.ref !== undefined) remove.push(header.ref);
        if (!remove.length) throw new Error('삭제할 대체 인사말 ref가 필요합니다.');
        return { task, data: { alternateGreetings: { upsert: [], remove: [...new Set(remove)] } } };
      }
      if (hasNonEmptyRemove) {
        if (hasPatch || hasRawContent || Object.hasOwn(header, 'text') || header.op === 'upsert') {
          throw new Error('대체 인사말 수정과 삭제를 한 블록에 섞을 수 없습니다.');
        }
        return { task, data: { alternateGreetings: { upsert: [], remove: [...new Set(header.remove)] } } };
      }
      const ref = Object.hasOwn(header, 'ref') ? header.ref : null;
      if ((hasPatch || hasRawContent) && Object.hasOwn(header, 'text')) {
        throw new Error('대체 인사말 text 값이 헤더와 원문 섹션에 중복 지정되었습니다.');
      }
      if (hasPatch && ref === null) throw new Error('새 대체 인사말(ref: null)에는 BEFORE/AFTER 부분편집을 사용할 수 없습니다.');
      const text = hasPatch ? patchVal() : (hasRawContent ? rawBody : deepClone(header.text));
      if (text === undefined) throw new Error('대체 인사말 본문이 비어 있습니다.');
      return { task, data: { alternateGreetings: { upsert: [{ ref, text }], remove: [] } } };
    }
    if ((hasPatch || hasRawContent) && Object.hasOwn(header, 'text')) {
      throw new Error('greeting: text 값이 헤더와 원문 섹션에 중복 지정되었습니다.');
    }
    if (hasPatch) return { task, data: { text: patchVal() } };
    if (hasRawContent) return { task, data: { text: rawBody } };
    if (Object.hasOwn(header, 'text')) return { task, data: { text: deepClone(header.text) } };
    throw new Error('greeting 제안 블록에 변경할 본문이 없습니다.');
  }

  if (task === 'lorebook') {
    if (Object.hasOwn(header, 'upsert')) assertArray(header.upsert, 'upsert');
    if (Object.hasOwn(header, 'remove')) assertStringArray(header.remove, 'remove');
    if (Object.hasOwn(header, 'entry')) assertPlainObject(header.entry, 'entry');
    if (header.op === 'remove') {
      if (!header.ref || header.ref === null) throw new Error('삭제할 로어북 ref가 필요합니다.');
      if (Object.hasOwn(header, 'field') || Object.hasOwn(header, 'entry') || Object.hasOwn(header, 'upsert') || hasAny(header, LORE_ENTRY_KEYS)) {
        throw new Error('삭제(op: remove) 블록에는 수정 필드를 함께 지정할 수 없습니다.');
      }
      return { task, data: { upsert: [], remove: [header.ref] } };
    }
    if (Object.hasOwn(header, 'upsert') || Object.hasOwn(header, 'remove')) {
      if (hasPatch || hasRawContent || Object.hasOwn(header, 'field') || Object.hasOwn(header, 'entry') || Object.hasOwn(header, 'ref') || hasAny(header, LORE_ENTRY_KEYS)) {
        throw new Error('upsert/remove 목록과 단건 옵션(field/ref/entry)·원문 섹션을 함께 지정할 수 없습니다.');
      }
      return { task, data: { upsert: deepClone(header.upsert ?? []), remove: deepClone(header.remove ?? []) } };
    }
    const ref = Object.hasOwn(header, 'ref') ? header.ref : null;
    if (hasPatch && ref === null) throw new Error('새 로어북(ref: null)에는 BEFORE/AFTER 부분편집을 사용할 수 없습니다.');
    const entry = Object.hasOwn(header, 'entry') ? deepClone(header.entry) : {};
    for (const k of LORE_ENTRY_KEYS) if (Object.hasOwn(header, k)) entry[k] = deepClone(header[k]);
    const targetField = header.field ?? 'content';
    if (!['content', 'comment', 'key', 'secondkey'].includes(targetField)) throw new Error(`lorebook에서 허용하지 않는 field: ${targetField}`);
    if (hasPatch || hasRawContent) {
      if (Object.hasOwn(entry, targetField)) throw new Error(`lorebook: ${targetField} 값이 헤더와 원문 섹션에 중복 지정되었습니다.`);
      entry[targetField] = hasPatch ? patchVal() : rawBody;
    } else if (Object.hasOwn(header, 'field') && !Object.hasOwn(entry, targetField)) {
      throw new Error(`lorebook: field(${targetField})에 해당하는 값이 없거나 지정한 필드와 충돌합니다.`);
    }
    if (!Object.keys(entry).length) throw new Error('lorebook 제안 블록에 entry 내용이 없습니다.');
    return { task, data: { upsert: [{ ref, entry }], remove: [] } };
  }

  if (task === 'regex') {
    if (Object.hasOwn(header, 'upsert')) assertArray(header.upsert, 'upsert');
    if (Object.hasOwn(header, 'remove')) assertStringArray(header.remove, 'remove');
    if (Object.hasOwn(header, 'rule')) assertPlainObject(header.rule, 'rule');
    if (header.op === 'remove') {
      if (!header.ref || header.ref === null) throw new Error('삭제할 정규식 ref가 필요합니다.');
      if (Object.hasOwn(header, 'field') || Object.hasOwn(header, 'rule') || Object.hasOwn(header, 'upsert') || hasAny(header, REGEX_RULE_KEYS) || Object.hasOwn(header, 'backgroundHTML')) {
        throw new Error('삭제(op: remove) 블록에는 수정 필드를 함께 지정할 수 없습니다.');
      }
      return { task, data: { upsert: [], remove: [header.ref] } };
    }
    if (header.field === 'backgroundHTML') {
      if (Object.hasOwn(header, 'ref') || Object.hasOwn(header, 'rule') || Object.hasOwn(header, 'upsert') || Object.hasOwn(header, 'remove') || hasAny(header, REGEX_RULE_KEYS)) {
        throw new Error('regex: field(backgroundHTML)에는 규칙 수정 필드를 함께 지정할 수 없습니다.');
      }
      if (hasAny(sections, ['IN', 'OUT'])) throw new Error('backgroundHTML에는 <<<IN>>>/<<<OUT>>> 섹션을 사용할 수 없습니다.');
      if ((hasPatch || hasRawContent) && Object.hasOwn(header, 'backgroundHTML')) {
        throw new Error('backgroundHTML 값이 헤더와 원문 섹션에 중복 지정되었습니다.');
      }
      const bg = hasPatch ? patchVal() : (hasRawContent ? rawBody : deepClone(header.backgroundHTML));
      if (bg === undefined) throw new Error('backgroundHTML 본문이 비어 있습니다.');
      return { task, data: { upsert: [], remove: [], backgroundHTML: bg } };
    }
    if (Object.hasOwn(header, 'upsert') || Object.hasOwn(header, 'remove')) {
      if (hasPatch || hasRawContent || hasAny(sections, ['IN', 'OUT']) || Object.hasOwn(header, 'field') || Object.hasOwn(header, 'rule') || Object.hasOwn(header, 'ref') || hasAny(header, REGEX_RULE_KEYS)) {
        throw new Error('upsert/remove 목록과 단건 옵션(field/ref/rule)·원문 섹션을 함께 지정할 수 없습니다.');
      }
      const data = { upsert: deepClone(header.upsert ?? []), remove: deepClone(header.remove ?? []) };
      if (Object.hasOwn(header, 'backgroundHTML')) data.backgroundHTML = deepClone(header.backgroundHTML);
      return { task, data };
    }
    if (Object.hasOwn(header, 'backgroundHTML') && !Object.hasOwn(header, 'field') && !Object.hasOwn(header, 'ref') && !Object.hasOwn(header, 'rule') && !hasAny(header, REGEX_RULE_KEYS) && !hasPatch && !hasRawContent && !hasAny(sections, ['IN', 'OUT'])) {
      return { task, data: { upsert: [], remove: [], backgroundHTML: deepClone(header.backgroundHTML) } };
    }
    const ref = Object.hasOwn(header, 'ref') ? header.ref : null;
    if (hasPatch && ref === null) throw new Error('새 정규식(ref: null)에는 BEFORE/AFTER 부분편집을 사용할 수 없습니다.');
    const rule = Object.hasOwn(header, 'rule') ? deepClone(header.rule) : {};
    for (const k of REGEX_RULE_KEYS) if (Object.hasOwn(header, k)) rule[k] = deepClone(header[k]);
    const targetField = header.field ?? 'out';
    if (!['in', 'out', 'comment'].includes(targetField)) throw new Error(`regex에서 허용하지 않는 field: ${targetField}`);
    if (Object.hasOwn(header, 'field') && Object.hasOwn(header, 'backgroundHTML')) {
      throw new Error(`regex: field(${targetField})에는 backgroundHTML을 함께 지정할 수 없습니다.`);
    }
    if (Object.hasOwn(sections, 'IN')) {
      if (Object.hasOwn(rule, 'in')) throw new Error('regex: in 값이 헤더와 <<<IN>>> 섹션에 중복 지정되었습니다.');
      rule.in = sections.IN;
    }
    if (Object.hasOwn(sections, 'OUT')) {
      if (Object.hasOwn(rule, 'out')) throw new Error('regex: out 값이 헤더와 <<<OUT>>> 섹션에 중복 지정되었습니다.');
      rule.out = sections.OUT;
    }
    if ((hasPatch || hasRawContent) && ((targetField === 'in' && Object.hasOwn(sections, 'IN')) || (targetField === 'out' && Object.hasOwn(sections, 'OUT')))) {
      throw new Error(`같은 필드(${targetField})에 원문 섹션과 다른 본문/BEFORE-AFTER를 함께 지정할 수 없습니다.`);
    }
    if (hasPatch) {
      if (Object.hasOwn(rule, targetField)) throw new Error(`regex: ${targetField} 값이 헤더와 BEFORE/AFTER에 중복 지정되었습니다.`);
      rule[targetField] = patchVal();
    } else if (hasRawContent) {
      if (Object.hasOwn(rule, targetField)) throw new Error(`regex: ${targetField} 값이 헤더와 원문 섹션에 중복 지정되었습니다.`);
      rule[targetField] = rawBody;
    } else if (Object.hasOwn(header, 'field') && !Object.hasOwn(rule, targetField)) {
      throw new Error(`regex: field(${targetField})에 해당하는 값이 없거나 지정한 필드와 충돌합니다.`);
    }
    if (!Object.keys(rule).length && !Object.hasOwn(header, 'backgroundHTML')) throw new Error('regex 제안 블록에 rule 내용이 없습니다.');
    const data = { upsert: Object.keys(rule).length ? [{ ref, rule }] : [], remove: [] };
    if (Object.hasOwn(header, 'backgroundHTML')) data.backgroundHTML = deepClone(header.backgroundHTML);
    return { task, data };
  }

  if (task === 'lua') {
    if (Object.hasOwn(header, 'scripts')) assertArray(header.scripts, 'scripts');
    if (Object.hasOwn(header, 'removeScripts')) assertStringArray(header.removeScripts, 'removeScripts');
    if (Object.hasOwn(header, 'variables')) assertPlainObject(header.variables, 'variables');
    if (Object.hasOwn(header, 'removeVariables')) assertStringArray(header.removeVariables, 'removeVariables');
    if (header.op === 'remove' || header.op === 'removeScript') {
      if (!header.ref || header.ref === null) throw new Error('삭제할 Lua ref가 필요합니다.');
      if (Object.hasOwn(header, 'field') || Object.hasOwn(header, 'comment') || Object.hasOwn(header, 'code') || Object.hasOwn(header, 'scripts') || Object.hasOwn(header, 'variables') || Object.hasOwn(header, 'removeVariables')) {
        throw new Error('삭제(op: remove) 블록에는 수정 필드를 함께 지정할 수 없습니다.');
      }
      return { task, data: { scripts: [], removeScripts: [header.ref], variables: {}, removeVariables: [] } };
    }
    const data = {
      scripts: Object.hasOwn(header, 'scripts') ? deepClone(header.scripts) : [],
      removeScripts: Object.hasOwn(header, 'removeScripts') ? deepClone(header.removeScripts) : [],
      variables: Object.hasOwn(header, 'variables') ? deepClone(header.variables) : {},
      removeVariables: Object.hasOwn(header, 'removeVariables') ? deepClone(header.removeVariables) : [],
    };
    const wantsScript = Object.hasOwn(header, 'ref') || Object.hasOwn(header, 'comment') || Object.hasOwn(header, 'code') || hasPatch || hasRawContent;
    if (Object.hasOwn(header, 'field') && (!wantsScript || Object.hasOwn(header, 'scripts'))) {
      throw new Error('lua: field 옵션은 단건 스크립트 수정(ref/code/comment 또는 원문 섹션)에서만 사용할 수 있습니다.');
    }
    if (wantsScript) {
      const ref = Object.hasOwn(header, 'ref') ? header.ref : null;
      if (hasPatch && ref === null) throw new Error('새 Lua 스크립트(ref: null)에는 BEFORE/AFTER 부분편집을 사용할 수 없습니다.');
      const targetField = header.field ?? 'code';
      if (!['code', 'comment'].includes(targetField)) throw new Error(`lua에서 허용하지 않는 field: ${targetField}`);
      const script = { ref };
      if (Object.hasOwn(header, 'comment')) script.comment = deepClone(header.comment);
      if (Object.hasOwn(header, 'code')) script.code = deepClone(header.code);
      if (hasPatch || hasRawContent) {
        if (Object.hasOwn(script, targetField)) throw new Error(`lua: ${targetField} 값이 헤더와 원문 섹션에 중복 지정되었습니다.`);
        script[targetField] = hasPatch ? patchVal() : rawBody;
      } else if (Object.hasOwn(header, 'field') && !Object.hasOwn(script, targetField)) {
        throw new Error(`lua: field(${targetField})에 해당하는 값이 없거나 지정한 필드와 충돌합니다.`);
      }
      data.scripts.push(script);
    }
    if (!data.scripts.length && !data.removeScripts.length && !Object.keys(data.variables).length && !data.removeVariables.length) {
      throw new Error('lua 제안 블록에 변경할 스크립트나 변수가 없습니다.');
    }
    return { task, data };
  }

  // choiceGreeting
  const data = {};
  if ((hasPatch || hasRawContent) && Object.hasOwn(header, 'text')) {
    throw new Error('choiceGreeting: text 값이 헤더와 원문 섹션에 중복 지정되었습니다.');
  }
  if (Object.hasOwn(header, 'text')) data.text = deepClone(header.text);
  if (hasPatch) data.text = patchVal();
  else if (hasRawContent) data.text = rawBody;
  if (Object.hasOwn(header, 'choices')) data.choices = deepClone(header.choices);
  if (Object.hasOwn(header, 'scripts')) data.scripts = deepClone(header.scripts);
  if (Object.hasOwn(header, 'variables')) data.variables = deepClone(header.variables);
  if (Object.hasOwn(header, 'regex')) data.regex = deepClone(header.regex);
  return { task, data };
}

function mergeTextValue(prev, next, label) {
  if (prev === undefined) { checkEditsCount(next); return deepClone(next); }
  if (isPlainObject(prev) && Array.isArray(prev.edits) && isPlainObject(next) && Array.isArray(next.edits)) {
    const combined = { edits: [...deepClone(prev.edits), ...deepClone(next.edits)] };
    checkEditsCount(combined);
    return combined;
  }
  if (typeof prev === 'string' && typeof next === 'string') {
    throw new Error(`${label}: 같은 필드를 전체 교체하는 블록이 중복되었습니다.`);
  }
  throw new Error(`${label}: 전체 문자열 교체와 부분편집(edits)을 한 응답에서 섞을 수 없습니다.`);
}

function mergeUpdateList(baseList, incomingList, payloadKey, mergeKeys) {
  const result = deepClone(baseList);
  for (const item of incomingList) {
    if (isPlainObject(item) && item.ref !== null && isPlainObject(item[payloadKey])) {
      const existing = result.find((x) => isPlainObject(x) && x.ref === item.ref);
      if (existing && isPlainObject(existing[payloadKey])) {
        for (const [k, v] of Object.entries(item[payloadKey])) {
          existing[payloadKey][k] = mergeKeys.includes(k)
            ? mergeTextValue(existing[payloadKey][k], v, `${item.ref}.${k}`)
            : deepClone(v);
        }
        continue;
      }
    }
    result.push(deepClone(item));
  }
  return result;
}

function mergeScriptList(baseScripts, incomingScripts) {
  const result = deepClone(baseScripts);
  for (const item of incomingScripts) {
    if (isPlainObject(item) && item.ref !== null) {
      const existing = result.find((x) => isPlainObject(x) && x.ref === item.ref);
      if (existing) {
        for (const k of ['comment', 'code']) {
          if (Object.hasOwn(item, k)) existing[k] = mergeTextValue(existing[k], item[k], `${item.ref}.${k}`);
        }
        continue;
      }
    }
    result.push(deepClone(item));
  }
  return result;
}

function mergeVariableMap(baseVars, incomingVars) {
  const result = deepClone(baseVars);
  for (const [k, v] of Object.entries(incomingVars)) {
    result[k] = mergeTextValue(result[k], v, `변수 ${k}`);
  }
  return result;
}

function mergeTaskData(task, base, incoming) {
  if (!base) return deepClone(incoming);
  const out = deepClone(base);
  const next = deepClone(incoming);
  if (task === 'description') {
    for (const [k, v] of Object.entries(next)) {
      if (k === 'depth_prompt') {
        const dp = { ...(out.depth_prompt ?? {}) };
        if (Object.hasOwn(v, 'depth')) dp.depth = v.depth;
        if (Object.hasOwn(v, 'role')) dp.role = v.role;
        if (Object.hasOwn(v, 'prompt')) dp.prompt = mergeTextValue(dp.prompt, v.prompt, 'depth_prompt.prompt');
        out.depth_prompt = dp;
      } else if (k === 'tags') {
        out.tags = v;
      } else {
        out[k] = mergeTextValue(out[k], v, `description.${k}`);
      }
    }
    return out;
  }
  if (task === 'greeting') {
    if (Object.hasOwn(next, 'text')) out.text = mergeTextValue(out.text, next.text, 'greeting.text');
    if (Object.hasOwn(next, 'alternateGreetings')) {
      const prev = out.alternateGreetings ?? { upsert: [], remove: [] };
      const upsert = deepClone(prev.upsert);
      for (const item of next.alternateGreetings.upsert) {
        if (isPlainObject(item) && item.ref !== null) {
          const existing = upsert.find((x) => isPlainObject(x) && x.ref === item.ref);
          if (existing) { existing.text = mergeTextValue(existing.text, item.text, item.ref); continue; }
        }
        upsert.push(item);
      }
      const remove = [...new Set([...prev.remove, ...next.alternateGreetings.remove])];
      out.alternateGreetings = { upsert, remove };
    }
    return out;
  }
  if (task === 'lorebook' || task === 'regex') {
    const payloadKey = task === 'lorebook' ? 'entry' : 'rule';
    const mergeKeys = task === 'lorebook' ? ['comment', 'key', 'secondkey', 'content'] : ['comment', 'in', 'out'];
    const merged = {
      upsert: mergeUpdateList(out.upsert, next.upsert, payloadKey, mergeKeys),
      remove: [...new Set([...out.remove, ...next.remove])],
    };
    if (task === 'regex' && (Object.hasOwn(out, 'backgroundHTML') || Object.hasOwn(next, 'backgroundHTML'))) {
      merged.backgroundHTML = Object.hasOwn(next, 'backgroundHTML')
        ? mergeTextValue(out.backgroundHTML, next.backgroundHTML, 'regex.backgroundHTML')
        : out.backgroundHTML;
    }
    return merged;
  }
  if (task === 'lua') {
    return {
      scripts: mergeScriptList(out.scripts, next.scripts),
      removeScripts: [...new Set([...out.removeScripts, ...next.removeScripts])],
      variables: mergeVariableMap(out.variables, next.variables),
      removeVariables: [...new Set([...out.removeVariables, ...next.removeVariables])],
    };
  }
  // choiceGreeting
  if (Object.hasOwn(next, 'text')) out.text = mergeTextValue(out.text, next.text, 'choiceGreeting.text');
  if (Object.hasOwn(next, 'choices')) {
    if (Object.hasOwn(out, 'choices')) throw new Error('choiceGreeting.choices: 같은 시작 상황 목록을 중복 지정할 수 없습니다.');
    out.choices = next.choices;
  }
  if (Object.hasOwn(next, 'scripts')) {
    out.scripts = Object.hasOwn(out, 'scripts') ? mergeScriptList(out.scripts, next.scripts) : next.scripts;
  }
  if (Object.hasOwn(next, 'variables')) {
    out.variables = Object.hasOwn(out, 'variables') ? mergeVariableMap(out.variables, next.variables) : next.variables;
  }
  if (Object.hasOwn(next, 'regex')) {
    out.regex = Object.hasOwn(out, 'regex') ? mergeUpdateList(out.regex, next.regex, 'rule', ['comment', 'in', 'out']) : next.regex;
  }
  return out;
}

export function parseFencedProposals(raw, activeTask, { repairJson, salvage = false, validateContribution, validatePlanItem, validateGroup, validatePlanList } = {}) {
  const { prose, proposalBlocks, planBlocks, unclosedKind } = extractFencedProposalBlocks(raw);
  if (unclosedKind) return { kind: 'truncated', unclosedKind };
  if (!proposalBlocks.length && !planBlocks.length) return null;
  if (proposalBlocks.length + planBlocks.length > MAX_PROPOSAL_BLOCKS) {
    return { kind: 'failed', errors: [`제안 블록이 상한(${MAX_PROPOSAL_BLOCKS}개)을 초과했습니다.`], allTextMismatch: false };
  }

  const repairs = [];
  const blockErrors = [];
  const blockErrorObjs = [];
  const plan = [];
  const recordErr = (label, err) => { blockErrors.push(label); blockErrorObjs.push(err); };
  const failResult = () => ({
    kind: 'failed',
    errors: blockErrors.length ? blockErrors : ['유효한 제안 블록을 찾지 못했습니다.'],
    allTextMismatch: blockErrorObjs.length > 0 && blockErrorObjs.every((e) => e?.textMismatch === true),
  });

  for (let i = 0; i < planBlocks.length; i++) {
    try {
      let parsed;
      try {
        parsed = parseJsonWithRepair(planBlocks[i], repairJson, repairs);
      } catch (err) {
        throw new Error('분할 계획 블록 JSON 문법 오류: ' + err.message);
      }
      checkSafeTree(parsed, '분할 계획 블록');
      let items = null;
      if (Array.isArray(parsed)) items = parsed;
      else if (isPlainObject(parsed)) {
        const extra = Object.keys(parsed).filter((k) => k !== 'plan');
        if (extra.length) throw new Error(`분할 계획 블록에서 허용하지 않는 필드: ${extra.join(', ')}`);
        if (Array.isArray(parsed.plan)) items = parsed.plan;
      }
      if (!items) throw new Error('plan 배열 또는 { "plan": [...] } 객체가 필요합니다.');
      if (typeof validatePlanItem === 'function') {
        for (const item of items) validatePlanItem(item);
      }
      plan.push(...items);
    } catch (err) {
      recordErr(`계획 블록 #${i + 1}: ${err.message}`, err);
      if (!salvage) return failResult();
    }
  }

  if (plan.length > 0 && typeof validatePlanList === 'function') {
    try {
      validatePlanList(plan);
    } catch (err) {
      recordErr(`분할 계획 검증 실패: ${err.message}`, err);
      if (!salvage) return failResult();
      plan.length = 0;
    }
  }

  const contributions = [];
  const defaultTask = activeTask === 'workshop' ? null : activeTask;
  for (let i = 0; i < proposalBlocks.length; i++) {
    try {
      const item = parseProposalBlockBody(proposalBlocks[i], defaultTask, { repairJson });
      if (activeTask !== 'workshop' && item.task !== activeTask) {
        throw new Error(`요청 작업(${activeTask})과 다른 task(${item.task})입니다.`);
      }
      if (typeof validateContribution === 'function') {
        validateContribution(item.task, item.data);
      }
      if (item.repairs.length) repairs.push(...item.repairs);
      contributions.push({ task: item.task, data: item.data });
    } catch (err) {
      recordErr(`제안 블록 #${i + 1}: ${err.message}`, err);
      if (!salvage) return failResult();
    }
  }

  if (!contributions.length && !plan.length) {
    return failResult();
  }

  const cleanProse = stripLeadingOocHeading(prose, { allowEmpty: true });
  let envelope;
  if (activeTask === 'workshop') {
    const mergedByTask = new Map();
    const order = [];
    for (const c of contributions) {
      try {
        if (!mergedByTask.has(c.task)) {
          mergedByTask.set(c.task, deepClone(c.data));
          order.push(c.task);
        } else {
          mergedByTask.set(c.task, mergeTaskData(c.task, mergedByTask.get(c.task), c.data));
        }
      } catch (err) {
        recordErr(`${c.task} 병합 오류: ${err.message}`, err);
        if (!salvage) return failResult();
      }
    }
    const keptOrder = [];
    for (const t of order) {
      if (typeof validateGroup === 'function') {
        try {
          validateGroup(t, mergedByTask.get(t));
        } catch (err) {
          recordErr(`${t} 검증 실패: ${err.message}`, err);
          mergedByTask.delete(t);
          if (!salvage) return failResult();
          continue;
        }
      }
      keptOrder.push(t);
    }
    if (keptOrder.includes('choiceGreeting')) {
      const conflicts = keptOrder.filter((t) => ['lua', 'regex', 'greeting'].includes(t));
      if (conflicts.length) {
        const msg = '시작 상황 묶음과 Lua·정규식·첫 메시지를 중복 제안할 수 없습니다.';
        const keepFirstChoice = keptOrder.indexOf('choiceGreeting') < Math.min(...conflicts.map((t) => keptOrder.indexOf(t)));
        if (!salvage) {
          recordErr(`workshop 검증 실패: ${msg}`, new Error(msg));
          return failResult();
        }
        const dropList = keepFirstChoice ? conflicts : ['choiceGreeting'];
        for (const dt of dropList) {
          recordErr(`${dt} 검증 실패: ${msg}`, new Error(msg));
          mergedByTask.delete(dt);
          const idx = keptOrder.indexOf(dt);
          if (idx >= 0) keptOrder.splice(idx, 1);
        }
      }
    }
    const changes = keptOrder.map((t) => ({ task: t, data: mergedByTask.get(t) }));
    if (!changes.length && !plan.length) return failResult();
    const data = !changes.length && plan.length && !cleanProse ? null : { reply: cleanProse, changes };
    envelope = { schemaVersion: 2, task: 'workshop', data, ...(plan.length ? { plan } : {}) };
  } else {
    let data = null;
    if (contributions.length) {
      for (const c of contributions) {
        try {
          data = mergeTaskData(activeTask, data, c.data);
        } catch (err) {
          recordErr(`${activeTask} 병합 오류: ${err.message}`, err);
          if (!salvage) return failResult();
        }
      }
      if (data !== null && typeof validateGroup === 'function') {
        try {
          validateGroup(activeTask, data);
        } catch (err) {
          recordErr(`${activeTask} 검증 실패: ${err.message}`, err);
          if (!salvage) return failResult();
          data = null;
        }
      }
      if (!data && !plan.length) return failResult();
    }
    envelope = { schemaVersion: 2, task: activeTask, data, ...(plan.length ? { plan } : {}) };
  }

  return { kind: 'ok', envelope, repairs, blockErrors, prose: cleanProse };
}
