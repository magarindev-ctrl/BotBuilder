export const CSS = `
:root {
  color-scheme: light;
  /* RisuHelper v1.3.10 calm light palette */
  --bg: #F7F6F3; --paper: #FFFEFC; --surface: #F2F2F0; --surface-2: #E9EBEF;
  --line: rgba(15, 23, 42, .09); --line-strong: rgba(15, 23, 42, .16);
  --ink: #24262C; --strong: #111318; --muted: #545E6E; --subtle: #5D6677;
  --accent: #3655A3; --accent-hover: #2A478C; --accent-bg: rgba(54, 85, 163, .10);
  --warm: #8D5111; --ok: #1A704E; --error: #9F343D; --err-bg: #FCEBEC; --err-line: #D97A82;
  --hover: #EAECEF; --hover-line: rgba(15, 23, 42, .22); --focus: rgba(54, 85, 163, .45);
  --primary-bg: #405DAF; --primary-ink: #FFFFFF; --primary-hover: #354F98;
  --selected: rgba(54, 85, 163, .12); --brand-line: rgba(54, 85, 163, .34);
  --hero-bg: linear-gradient(135deg, #F2F4F8, #F7F6F3); --hero-line: rgba(54, 85, 163, .18);
  --hero-ink: #3E485B; --step-line: rgba(54, 85, 163, .22);
  --chat-bg: #F5F5F2; --bubble-bg: #435D91; --bubble-ink: #FFFFFF;
  --candidate-bg: #FFFEFA; --candidate-line: rgba(217, 161, 74, .65); --candidate-tag: #FFF4DA; --candidate-ink: #8D5111;
  --diff-bg: #F2F2F0; --before-bg: #FBE6E7; --before-ink: #9F343D; --after-bg: #E4F4EB; --after-ink: #1A704E;
  --warn-bg: #FFF4DA; --warn-line: #D9A14A; --warn-ink: #8D5111;
  --toast-bg: #242936; --overlay: rgba(15, 23, 42, .38);
  --code-inline-bg: rgba(54, 85, 163, .09); --code-inline-line: rgba(54, 85, 163, .24); --code-inline-ink: #2A478C;
  --cbs-bg: rgba(190, 24, 93, .08); --cbs-line: rgba(190, 24, 93, .24); --cbs-ink: #9D174D;
  --syn-kw: #7C3AED; --syn-str: #15803D; --syn-num: #B45309; --syn-cmt: #545E6E; --syn-fn: #1D4ED8; --syn-op: #BE185D;
  --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", "Pretendard", sans-serif;
  font-size: 14px;
}
:root[data-theme=dark] {
  color-scheme: dark;
  /* RisuHelper v1.3.10 calm dark palette */
  --bg: #18191D; --paper: #1D1F24; --surface: #25282F; --surface-2: #30343D;
  --line: rgba(255, 255, 255, .085); --line-strong: rgba(255, 255, 255, .15);
  --ink: #EEEFF2; --strong: #F8FAFC; --muted: #ADB3C0; --subtle: #9EA6B5;
  --accent: #A9BFFF; --accent-hover: #C2D2FF; --accent-bg: rgba(169, 191, 255, .12);
  --warm: #F0C679; --ok: #81D6AF; --error: #F4ABAC; --err-bg: #3C272C; --err-line: rgba(244, 171, 172, .40);
  --hover: #30343D; --hover-line: rgba(255, 255, 255, .20); --focus: rgba(169, 191, 255, .45);
  --primary-bg: #526DC0; --primary-ink: #FFFFFF; --primary-hover: #5F79CA;
  --selected: rgba(169, 191, 255, .14); --brand-line: rgba(169, 191, 255, .36);
  --hero-bg: linear-gradient(135deg, #1E2129, #25282F); --hero-line: rgba(169, 191, 255, .18);
  --hero-ink: #C9D0DE; --step-line: rgba(169, 191, 255, .24);
  --chat-bg: #1B1D22; --bubble-bg: #34496F; --bubble-ink: #F5F7FF;
  --candidate-bg: #24272F; --candidate-line: rgba(240, 198, 121, .45); --candidate-tag: #3A3023; --candidate-ink: #F0C679;
  --diff-bg: #18191D; --before-bg: #3B282E; --before-ink: #F4ABAC; --after-bg: #20382F; --after-ink: #81D6AF;
  --warn-bg: #3A3023; --warn-line: rgba(240, 198, 121, .40); --warn-ink: #F0C679;
  --toast-bg: #30343D; --overlay: rgba(8, 10, 14, .56);
  --code-inline-bg: rgba(169, 191, 255, .12); --code-inline-line: rgba(169, 191, 255, .28); --code-inline-ink: #C2D2FF;
  --cbs-bg: rgba(244, 114, 182, .13); --cbs-line: rgba(244, 114, 182, .30); --cbs-ink: #F9A8D4;
  --syn-kw: #C084FC; --syn-str: #86EFAC; --syn-num: #FBBF24; --syn-cmt: #ADB3C0; --syn-fn: #60A5FA; --syn-op: #F472B6;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { width: 100%; height: 100%; min-height: 0; margin: 0; overflow: hidden; }
body { background: var(--bg); color: var(--ink); -webkit-font-smoothing: antialiased; }
#story-workshop {
  position: fixed; inset: 0; isolation: isolate;
  display: grid; grid-template-rows: auto auto minmax(0, 1fr);
  min-width: 0; min-height: 0; overflow: hidden;
  background: var(--bg); color: var(--ink);
}
button, input, textarea, select { font: inherit; }
button {
  cursor: pointer; border: 1px solid var(--line); color: var(--ink); background: var(--surface);
  border-radius: 9px; padding: 8px 12px; min-height: 36px; max-width: 100%;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
button:hover { background: var(--surface-2); border-color: var(--hover-line); }
button:disabled { opacity: .48; cursor: not-allowed; }
button.primary { background: var(--primary-bg); color: var(--primary-ink); border-color: var(--primary-bg); font-weight: 650; }
button.primary:hover { background: var(--primary-hover); }
button.ghost { background: transparent; border-color: transparent; }
button.ghost:hover { background: var(--surface); border-color: var(--line); }
button.small { padding: 5px 9px; min-height: 30px; font-size: 12px; }
button.danger { color: var(--error); border-color: var(--err-line); }
button.danger:hover { background: var(--err-bg); }
button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
input, textarea, select {
  border: 1px solid var(--line-strong); border-radius: 8px; background: var(--paper); color: var(--ink);
  padding: 9px 11px; min-width: 0; max-width: 100%;
}
textarea { resize: vertical; line-height: 1.65; min-height: 110px; width: 100%; }
textarea::placeholder, input::placeholder { color: var(--muted); opacity: 1; }
input:not([type=checkbox]), select { width: 100%; }
input[type=checkbox] { accent-color: var(--primary-bg); }
textarea.code, .code, pre { font-family: var(--mono); font-size: 12px; tab-size: 2; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.65; margin: 0; min-width: 0; }
h1, h2, h3, h4, p { margin: 0; overflow-wrap: anywhere; }
h1 { font-size: 18px; letter-spacing: -.5px; color: var(--strong); }
h2 { font-size: 20px; font-weight: 650; letter-spacing: -.4px; color: var(--strong); }
h3 { font-size: 14px; font-weight: 650; color: var(--strong); }
h4 { font-size: 12.5px; font-weight: 650; color: var(--muted); }
.muted { color: var(--muted); font-size: 12px; line-height: 1.6; }
.eyebrow { font-size: 10.5px; letter-spacing: 1.8px; color: var(--accent); font-weight: 700; }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.between { justify-content: space-between; }
.stack { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.fill { flex: 1; min-width: 0; }
.pill { font-size: 11px; border-radius: 20px; background: var(--accent-bg); color: var(--accent); padding: 3px 9px; white-space: nowrap; font-weight: 600; }
.warn { color: var(--warn-ink); background: var(--warn-bg); border: 1px solid var(--warn-line); border-radius: 8px; padding: 10px; line-height: 1.6; font-size: 12px; }
.error { color: var(--error); }
.topbar {
  min-height: 68px; padding: 12px 22px; display: flex; flex-wrap: wrap;
  align-items: center; justify-content: space-between; gap: 10px 16px;
  border-bottom: 1px solid var(--line); background: var(--paper); min-width: 0;
}
.brand { display: flex; gap: 11px; align-items: center; flex-shrink: 0; }
.brandmark {
  display: grid; place-items: center; width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 10px; background: var(--primary-bg); color: #FFFFFF;
  font-size: 14px; font-weight: 750; letter-spacing: -.5px;
}
.document-title { flex: 1 1 180px; flex-wrap: nowrap; overflow: hidden; }
.document-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--strong); }
.header-actions { flex: 0 1 auto; }
.toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 7px; min-width: 0;
  padding: 9px 22px; border-bottom: 1px solid var(--line); background: var(--paper);
}
.toolbar-files, .toolbar-saves { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; min-width: 0; }
.toolbar-saves { margin-left: auto; }
.workspace {
  display: grid; grid-template-columns: 172px minmax(0, 1fr) minmax(340px, 440px);
  min-width: 0; min-height: 0; overflow: hidden; background: var(--bg);
}
.sidebar { padding: 20px 10px; border-right: 1px solid var(--line); background: var(--paper); overflow: auto; min-width: 0; min-height: 0; }
.sidebar .eyebrow { padding: 0 12px 12px; display: block; }
.navitem { display: flex; gap: 9px; text-align: left; width: 100%; border: 0; background: transparent; padding: 11px 10px; margin: 2px 0; border-radius: 8px; align-items: center; color: var(--muted); }
.navitem:hover { background: var(--surface); color: var(--ink); }
.navitem[aria-current=page] { color: var(--accent); background: var(--selected); font-weight: 650; }
.navnum { font-family: var(--mono); color: var(--subtle); font-size: 11px; flex-shrink: 0; }
.navlabel { min-width: 0; }
.navmeta { margin-left: auto; display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.navcount { color: var(--subtle); font-size: 11px; }
.navcount:empty { display: none; }
.navdot { display: none; width: 7px; height: 7px; border-radius: 50%; background: var(--warm); }
.navitem[data-changed=true] .navdot { display: inline-block; }
.sidefoot { margin: 22px 10px; padding-top: 14px; border-top: 1px solid var(--line); }
.editor { overflow: auto; min-width: 0; min-height: 0; padding: 26px 30px 60px; background: var(--bg); overscroll-behavior: contain; }
.sectionhead { margin-bottom: 22px; }
.sectionhead p { margin-top: 6px; }
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.field > span:first-child { font-size: 12px; font-weight: 650; color: var(--strong); }
.card { background: var(--paper); border: 1px solid var(--line); border-radius: 12px; padding: 16px; min-width: 0; }
.grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; min-width: 0; }
.ruled { border: 0; border-top: 1px solid var(--line); margin: 8px 0; }
.hero { padding: 22px; border: 1px solid var(--hero-line); border-radius: 14px; background: var(--hero-bg); min-width: 0; }
.hero h2 { font-weight: 650; font-size: 22px; line-height: 1.4; color: var(--strong); }
.hero p { max-width: 620px; margin-top: 10px; line-height: 1.7; font-size: 13px; color: var(--hero-ink); }
.steps { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
.step { border: 1px solid var(--step-line); border-radius: 20px; padding: 4px 10px; color: var(--accent); background: var(--accent-bg); font-size: 11px; font-weight: 600; }
.list-editor { display: grid; grid-template-columns: var(--list-nav, 170px) 14px minmax(0, 1fr); gap: 0 8px; min-width: 0; }
.list-editor[data-collapsed=true] { grid-template-columns: minmax(0, 1fr); }
.list-editor[data-collapsed=true] > .itemlist, .list-editor[data-collapsed=true] > .list-splitter { display: none; }
.list-splitter { position: relative; cursor: col-resize; touch-action: none; border-radius: 6px; min-height: 48px; align-self: stretch; }
.list-splitter::before { content: ""; position: absolute; left: 5px; top: 0; bottom: 0; width: 4px; border-radius: 4px; background: var(--line-strong); transition: background .15s; }
.list-splitter:hover::before, .list-splitter:focus-visible::before, .list-splitter.is-dragging::before { background: var(--accent); }
.list-splitter:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.list-collapse { margin-left: auto; }
.preset-block-list { max-height: 560px; overflow: auto; }
.itemlist { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.listitem { padding: 10px; text-align: left; overflow-wrap: anywhere; min-height: 42px; background: var(--paper); contain: layout style; }
.listitem.active { border-color: var(--brand-line); background: var(--accent-bg); color: var(--accent); font-weight: 600; }
.itemlist.lore-request-list {
  display: flex; flex-direction: column; align-self: start;
  width: 100%; min-width: 0; min-height: 0; max-height: 560px;
  overflow-y: auto; overflow-x: hidden; gap: 8px;
  padding: 2px; scrollbar-gutter: stable; touch-action: pan-y;
}
.lore-request-item {
  display: flex; flex-direction: column; flex: 0 0 auto;
  width: 100%; min-width: 0; gap: 2px; padding: 6px;
  border: 1px solid var(--line); border-radius: 10px; background: var(--paper);
}
.lore-request-item.is-selected { border-color: var(--brand-line); background: var(--accent-bg); }
.lore-folder-item { display: flex; flex-direction: column; flex: 0 0 auto; width: 100%; min-width: 0; gap: 2px; padding: 6px; border: 1px solid var(--line); border-radius: 10px; background: var(--paper); }
.lore-folder-item.is-selected { border-color: var(--brand-line); }
.lore-folder-item.is-selected > .lore-folder-head { background: var(--accent-bg); border-radius: 8px; }
.lore-folder-head { display: flex; align-items: center; gap: 4px; min-width: 0; }
.lore-folder-head .listitem { flex: 1 1 auto; font-weight: 650; background: transparent; border-color: transparent; }
.lore-folder-disclosure { flex: 0 0 32px; width: 32px; min-height: 44px; padding: 0; border: 0; background: transparent; font-size: 14px; color: var(--muted); }
.lore-folder-count { flex: 0 0 auto; font-size: 11px; padding-right: 6px; }
.lore-folder-children { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 2px 10px; padding-left: 8px; border-left: 2px solid var(--line-strong); min-width: 0; }
.lore-folder-children:empty { display: none; }
.lore-folder-toggle input[type=checkbox]:indeterminate { opacity: .8; }
.module-card > summary { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; font-size: 14px; color: var(--ink); }
.module-card > summary h3 { font-size: 15px; }
.preview-message > summary { font-size: 13px; color: var(--ink); font-weight: 650; }
.lore-request-list .listitem {
  display: block; width: 100%; min-width: 0; max-width: none;
  min-height: 44px; height: auto; padding: 10px; line-height: 1.5;
  white-space: normal; overflow-wrap: anywhere; word-break: break-word;
}
.lore-request-toggle.row {
  flex-wrap: nowrap; min-height: 44px; width: 100%; margin: 0;
  padding: 8px 10px; gap: 10px; cursor: pointer; line-height: 1.5;
  overflow-wrap: anywhere;
}
.lore-request-toggle input[type=checkbox] {
  flex: 0 0 20px; width: 20px; height: 20px; min-width: 20px; margin: 0;
}
.textarea-large { min-height: 330px; }
.bias-row { display: grid; grid-template-columns: minmax(0, 1fr) 96px auto; gap: 8px; align-items: center; }

/* Conversation panel */
.conversation {
  position: relative; display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden;
  border-left: 1px solid var(--line); background: var(--chat-bg);
}
.conversation.drop-active::after {
  content: "파일·이미지를 여기에 놓아 첨부하세요";
  position: absolute; inset: 10px; z-index: 40;
  display: grid; place-items: center;
  border: 2px dashed var(--accent); border-radius: 14px;
  background: rgba(82, 109, 192, .16); color: var(--strong);
  font-weight: 700; font-size: 14px; pointer-events: none;
}
.chathead { padding: 14px 16px 12px; border-bottom: 1px solid var(--line); background: var(--paper); flex-shrink: 0; }
.chathead-actions { display: flex; align-items: center; gap: 6px; }
.messages {
  flex: 1 1 0; min-height: 0; min-width: 0; overflow: auto; padding: 18px 16px;
  display: flex; flex-direction: column; gap: 16px; overscroll-behavior: contain;
}
.message { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex-shrink: 0; content-visibility: auto; contain-intrinsic-size: auto 96px; }
.message.user { align-items: flex-end; }
.msghead { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-width: 0; }
.message.user .msghead { justify-content: flex-end; }
.msglabel { font-size: 11px; letter-spacing: .2px; color: var(--subtle); display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.msgtask { font-size: 10px; letter-spacing: 0; padding: 1px 7px; border-radius: 10px; background: var(--accent-bg); color: var(--accent); font-weight: 650; }
.compacted-tag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--surface-2); color: var(--muted); }
.msg-actions { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; flex-shrink: 0; }
.msg-act {
  appearance: none; border: 1px solid var(--line); background: var(--surface); color: var(--muted);
  border-radius: 6px; padding: 2px 7px; min-height: 24px; font-size: 11px; font-weight: 600;
}
.msg-act:hover { border-color: var(--accent); color: var(--accent); background: var(--surface-2); }
.msg-act.danger { color: var(--error); border-color: var(--err-line); }
.msg-act.danger:hover { background: var(--err-bg); }
.bubble { font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; min-width: 0; }
.bubble.plain { white-space: pre-wrap; }
.message.user .bubble {
  background: var(--bubble-bg); color: var(--bubble-ink);
  border-radius: 12px 12px 3px 12px; padding: 10px 13px; max-width: 94%;
  white-space: pre-wrap;
}
.message.user .bubble.editing {
  width: 100%; max-width: 100%; background: var(--surface); color: var(--ink);
  border: 1px solid var(--accent); padding: 10px; white-space: normal;
}
.message.assistant .bubble { padding: 0 2px; color: var(--ink); }
.message.assistant .bubble.error {
  color: var(--error); background: var(--err-bg); border: 1px solid var(--err-line);
  border-radius: 10px; padding: 10px 12px; white-space: pre-wrap;
}
.error-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 2px; }
.user-edit-box { display: flex; flex-direction: column; gap: 8px; }
.user-edit-textarea { min-height: 76px; max-height: 220px; background: var(--bg); color: var(--ink); border-color: var(--line-strong); font-size: 13px; }
.user-edit-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.edit-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 7px; background: var(--paper); border: 1px solid var(--line-strong); font-size: 11px; color: var(--ink); }
.edit-chip button { min-height: 20px; padding: 0 4px; border: 0; background: transparent; color: var(--muted); font-size: 12px; }
.edit-chip button:hover { color: var(--error); }
.recovery-bar {
  display: flex; flex-direction: column; gap: 6px; padding: 9px 14px;
  background: var(--warn-bg); border-top: 1px solid var(--warn-line); flex-shrink: 0;
}
.recovery-title { font-size: 12px; font-weight: 700; color: var(--warn-ink); }
.recovery-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

/* Compaction summary card */
.compaction-card {
  padding: 9px 11px; border-radius: 10px; background: var(--surface);
  border: 1px dashed var(--accent); font-size: 12px; flex-shrink: 0;
}
.compaction-card > summary { cursor: pointer; font-weight: 700; color: var(--accent); padding: 0; }
.compaction-body { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
.compaction-textarea { min-height: 110px; background: var(--bg); font-size: 12px; }

/* RisuHelper v1.3.10 Markdown & Code Cards */
.bb-md { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.bb-md-plain { white-space: pre-wrap; overflow-wrap: anywhere; font-family: inherit; font-size: 13px; line-height: 1.65; }
.bb-md-p { margin: 0; color: var(--ink); }
.bb-md-h1, .bb-md-h2, .bb-md-h3, .bb-md-h4, .bb-md-h5, .bb-md-h6 { margin: 6px 0 2px; font-weight: 700; line-height: 1.35; color: var(--strong); }
.bb-md > :first-child { margin-top: 0; }
.bb-md-h1 { font-size: 15.5px; padding-bottom: 4px; border-bottom: 1px solid var(--line); }
.bb-md-h2 { font-size: 14.5px; padding-bottom: 3px; border-bottom: 1px solid var(--line); color: var(--accent); }
.bb-md-h3 { font-size: 13.5px; }
.bb-md-h4, .bb-md-h5, .bb-md-h6 { font-size: 12.5px; color: var(--muted); }
.bb-md-strong { font-weight: 700; color: var(--strong); }
.bb-md-em { font-style: italic; }
.bb-md-del { text-decoration: line-through; color: var(--muted); }
.bb-md-code {
  display: inline; padding: 1px 5px; margin: 0 1px; border-radius: 5px;
  background: var(--code-inline-bg); border: 1px solid var(--code-inline-line); color: var(--code-inline-ink);
  font-family: var(--mono); font-size: 12px; word-break: break-word;
}
.bb-md-cbs {
  display: inline; padding: 1px 5px; margin: 0 1px; border-radius: 5px;
  background: var(--cbs-bg); border: 1px solid var(--cbs-line); color: var(--cbs-ink);
  font-family: var(--mono); font-size: 11.5px; font-weight: 600;
}
.bb-md-link { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
.bb-md-link:hover { color: var(--accent-hover); }
.bb-md-hr { border: 0; border-top: 1px solid var(--line); margin: 4px 0; }
.bb-md-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.bb-md-list.nested { margin-top: 4px; }
.bb-md-li { line-height: 1.55; }
.bb-md-li::marker { color: var(--accent); font-weight: 600; }
.bb-md-li.task { list-style: none; margin-left: -18px; display: flex; align-items: flex-start; gap: 7px; }
.bb-md-check { display: inline-flex; align-items: center; justify-content: center; width: 15px; height: 15px; margin-top: 3px; border-radius: 4px; border: 1px solid var(--line-strong); background: var(--bg); font-size: 10px; font-weight: 700; flex-shrink: 0; }
.bb-md-check.done { border-color: var(--ok); background: var(--after-bg); color: var(--ok); }
.bb-md-quote { margin: 0; padding: 7px 11px; border-left: 3px solid var(--accent); background: var(--surface); border-radius: 0 8px 8px 0; color: var(--muted); }
.bb-md-callout { padding: 8px 11px; border-radius: 8px; border: 1px solid var(--line); border-left-width: 3px; background: var(--surface); display: flex; flex-direction: column; gap: 4px; }
.bb-md-callout-title { font-size: 11.5px; font-weight: 700; }
.bb-md-callout.callout-note { border-left-color: var(--accent); }
.bb-md-callout.callout-note .bb-md-callout-title { color: var(--accent); }
.bb-md-callout.callout-tip { border-left-color: var(--ok); }
.bb-md-callout.callout-tip .bb-md-callout-title { color: var(--ok); }
.bb-md-callout.callout-important { border-left-color: var(--syn-kw); }
.bb-md-callout.callout-important .bb-md-callout-title { color: var(--syn-kw); }
.bb-md-callout.callout-warning { border-left-color: var(--warn-line); background: var(--warn-bg); }
.bb-md-callout.callout-warning .bb-md-callout-title { color: var(--warn-ink); }
.bb-md-callout.callout-caution { border-left-color: var(--err-line); background: var(--err-bg); }
.bb-md-callout.callout-caution .bb-md-callout-title { color: var(--error); }
.bb-md-table-wrap { width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
.bb-md-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.bb-md-table th, .bb-md-table td { padding: 6px 9px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.bb-md-table thead th { background: var(--surface-2); color: var(--strong); font-weight: 700; white-space: nowrap; }
.bb-md-table tbody tr:last-child td { border-bottom: 0; }
.bb-code-card { min-width: 0; max-width: 100%; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--bg); overflow: hidden; }
.bb-code-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 10px; background: var(--surface); border-bottom: 1px solid var(--line); }
.bb-code-meta { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
.bb-code-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); flex-shrink: 0; }
.bb-code-dot.lang-lua { background: var(--syn-fn); }
.bb-code-dot.lang-json, .bb-code-dot.lang-js, .bb-code-dot.lang-ts { background: var(--syn-num); }
.bb-code-dot.lang-html, .bb-code-dot.lang-css { background: var(--syn-op); }
.bb-code-dot.lang-regex { background: var(--syn-kw); }
.bb-code-dot.lang-diff { background: var(--syn-str); }
.bb-code-lang { font-family: var(--mono); font-size: 10.5px; font-weight: 700; letter-spacing: .04em; color: var(--muted); flex-shrink: 0; }
.bb-code-lang.lang-lua { color: var(--syn-fn); }
.bb-code-lang.lang-json, .bb-code-lang.lang-js, .bb-code-lang.lang-ts { color: var(--syn-num); }
.bb-code-lang.lang-html, .bb-code-lang.lang-css { color: var(--syn-op); }
.bb-code-lang.lang-regex { color: var(--syn-kw); }
.bb-code-lang.lang-diff { color: var(--syn-str); }
.bb-code-file { font-family: var(--mono); font-size: 11px; color: var(--ink); opacity: .85; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bb-code-lines { font-size: 10.5px; color: var(--muted); flex-shrink: 0; }
.bb-code-copy { border: 1px solid var(--line-strong); background: var(--paper); color: var(--ink); border-radius: 6px; padding: 2px 8px; min-height: 24px; font-size: 11px; font-weight: 600; flex-shrink: 0; }
.bb-code-copy:hover { border-color: var(--accent); color: var(--accent); }
.bb-code-grid { display: flex; align-items: stretch; overflow-x: auto; position: relative; }
.bb-code-single { overflow-x: auto; }
.bb-code-gutter {
  position: sticky; left: 0; flex-shrink: 0; padding: 9px 8px 9px 10px;
  border-right: 1px solid var(--line); background: var(--bg); color: var(--muted);
  font-family: var(--mono); font-size: 12px; line-height: 19px; text-align: right;
  white-space: pre; user-select: none;
}
.bb-code-pre { margin: 0; padding: 9px 11px; flex: 1; min-width: 0; font-family: var(--mono); font-size: 12px; line-height: 19px; white-space: pre; color: var(--ink); }
.bb-code-content { font-family: inherit; }
.bb-tok-kw { color: var(--syn-kw); font-weight: 600; }
.bb-tok-str { color: var(--syn-str); }
.bb-tok-num { color: var(--syn-num); }
.bb-tok-cmt { color: var(--syn-cmt); font-style: italic; }
.bb-tok-fn { color: var(--syn-fn); }
.bb-tok-op { color: var(--syn-op); font-weight: 600; }
.bb-tok-add { color: var(--after-ink); background: var(--after-bg); border-radius: 3px; padding: 0 3px; }
.bb-tok-del { color: var(--before-ink); background: var(--before-bg); border-radius: 3px; padding: 0 3px; }

/* Attachments & Mentions & Lightbox */
.attach-tray { display: flex; flex-wrap: wrap; gap: 6px; max-height: 112px; overflow-y: auto; }
.file-chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 8px;
  background: var(--surface); border: 1px solid var(--line-strong); font-size: 11.5px; color: var(--ink); max-width: 100%;
}
.file-chip-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px; }
.msg-file-details { width: 100%; max-width: 94%; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); padding: 4px 9px; font-size: 11.5px; }
.msg-file-details > summary { cursor: pointer; color: var(--accent); padding: 2px 0; }
.msg-thumb { cursor: zoom-in; border-radius: 8px; border: 1px solid var(--line-strong); background: var(--bg); }
.mention-wrap { position: relative; min-width: 0; }
.mention-popup {
  position: fixed; z-index: 60; left: 12px; right: 12px; bottom: 88px;
  max-height: 220px; overflow-y: auto; padding: 4px;
  background: var(--paper); border: 1px solid var(--line-strong); border-radius: 10px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, .28); display: flex; flex-direction: column; gap: 2px;
}
.mention-item {
  width: 100%; border: 0; background: transparent; text-align: left; padding: 6px 8px; min-height: 32px;
  border-radius: 7px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
.mention-item:hover, .mention-item.active { background: var(--accent-bg); color: var(--accent); }
.mention-item-main { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.mention-item-title { font-size: 12px; font-weight: 600; color: var(--strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mention-item-sub { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mention-badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--surface-2); color: var(--muted); flex-shrink: 0; }
.mention-badge.excluded { background: var(--warn-bg); color: var(--warn-ink); }
.char-counter { font-size: 11px; color: var(--muted); text-align: right; font-family: var(--mono); }
.char-counter.warn-text { color: var(--warn-ink); font-weight: 600; }
.lightbox-overlay {
  position: fixed; inset: 0; z-index: 200; background: rgba(8, 10, 14, .78);
  backdrop-filter: blur(3px); display: grid; place-items: center; padding: 18px;
}
.lightbox {
  background: var(--paper); border: 1px solid var(--line-strong); border-radius: 12px;
  max-width: min(92vw, 1080px); max-height: 92vh; display: flex; flex-direction: column; overflow: hidden;
  box-shadow: 0 18px 48px rgba(0, 0, 0, .55);
}
.lightbox-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; background: var(--bg); border-bottom: 1px solid var(--line); }
.lightbox-body { padding: 12px; overflow: auto; display: flex; align-items: center; justify-content: center; background: var(--bg); }
.lightbox-img { max-width: 100%; max-height: 76vh; border-radius: 6px; display: block; }

/* Audit & Porting dialogs */
.audit-summary { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.audit-item { display: flex; gap: 8px; align-items: flex-start; padding: 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); font-size: 12.5px; }
.audit-item.error { border-color: var(--err-line); background: var(--err-bg); }
.audit-item.warn { border-color: var(--warn-line); background: var(--warn-bg); }
.audit-sev { font-size: 10.5px; font-weight: 700; padding: 1px 6px; border-radius: 999px; flex-shrink: 0; background: var(--paper); color: var(--strong); }
.port-section { border: 1px solid var(--line); border-radius: 10px; padding: 12px; background: var(--surface); display: flex; flex-direction: column; gap: 8px; }
.port-list { max-height: 200px; overflow: auto; display: flex; flex-direction: column; gap: 4px; }

.chatempty { margin: auto 0; padding: 20px 8px; color: var(--muted); }
.chatempty h3 { color: var(--strong); font-size: 16px; font-weight: 650; margin-bottom: 10px; }
.chatempty p { font-size: 12.5px; line-height: 1.85; }
.composer {
  flex: 0 1 auto; min-height: 0; min-width: 0; overflow: auto;
  padding: 12px 14px 14px; background: var(--paper); border-top: 1px solid var(--line);
  display: flex; flex-direction: column; gap: 8px; overscroll-behavior: contain;
}
.composer > * { flex-shrink: 0; }
.composer textarea { min-height: 76px; max-height: 180px; }
.composer select { font-size: 12px; padding: 7px; }
.request-options { display: grid; grid-template-columns: minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr); gap: 6px; }
.candidate { background: var(--candidate-bg); border: 1px solid var(--candidate-line); border-left-width: 4px; border-radius: 10px; padding: 13px; display: flex; flex-direction: column; gap: 10px; min-width: 0; flex-shrink: 0; }
.candidate .pill { background: var(--candidate-tag); color: var(--candidate-ink); }
.undo-bar { border: 1px dashed var(--candidate-line); border-radius: 10px; padding: 8px 12px; flex-shrink: 0; background: var(--surface); }
.diff { border: 1px solid var(--line-strong); border-radius: 8px; padding: 10px; max-height: 360px; overflow: auto; background: var(--diff-bg); min-width: 0; }
.diff .before { color: var(--before-ink); background: var(--before-bg); padding: 8px; border-radius: 6px; }
.diff .after { color: var(--after-ink); background: var(--after-bg); padding: 8px; margin-top: 6px; border-radius: 6px; }
details { min-width: 0; }
details > summary { cursor: pointer; font-size: 12px; color: var(--accent); padding: 5px 0; font-weight: 600; }
details[open] > summary { margin-bottom: 8px; }
.mode-strip { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; font-size: 12px; color: var(--muted); line-height: 1.5; }
.mode-pill { background: var(--accent-bg); color: var(--accent); font-weight: 650; padding: 2px 9px; border-radius: 20px; font-size: 11.5px; white-space: nowrap; }
.mode-strip[data-task=workshop] .mode-pill { background: var(--surface-2); color: var(--ink); }
.mode-scope { flex: 1 1 200px; min-width: 0; }
.jobbar { display: flex; align-items: center; gap: 8px; color: var(--accent); font-size: 12px; min-height: 22px; }
.job-hint { color: var(--warn-ink); }
.spinner { display: inline-block; flex-shrink: 0; width: 13px; height: 13px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: spin .8s linear infinite; vertical-align: middle; margin-right: 6px; }
@keyframes spin { to { transform: rotate(360deg); } }
.toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); z-index: 1000; background: var(--toast-bg); color: #F8FAFC; padding: 11px 16px; border-radius: 10px; border: 1px solid rgba(255,255,255,.12); max-width: min(700px, 90vw); box-shadow: 0 8px 28px rgba(0,0,0,.35); font-size: 13px; line-height: 1.55; pointer-events: none; display: flex; align-items: flex-start; gap: 12px; }
.toast-text { white-space: pre-wrap; overflow-wrap: anywhere; min-width: 0; }
.toast.bad { background: #7B2E36; pointer-events: auto; user-select: text; max-height: 60vh; overflow: auto; }
.toast-close { flex-shrink: 0; color: #FFFFFF; background: transparent; border-color: rgba(255,255,255,.5); }
.toast-close:hover { background: rgba(255,255,255,.14); border-color: #FFFFFF; }
.modal-overlay { position: fixed; inset: 0; background: var(--overlay); backdrop-filter: blur(2px); z-index: 100; display: grid; place-items: center; padding: 20px; }
.modal { background: var(--paper); border: 1px solid var(--line-strong); border-radius: 14px; width: min(860px, 100%); max-height: 100%; min-height: 0; min-width: 0; display: flex; flex-direction: column; box-shadow: 0 18px 60px rgba(0,0,0,.4); }
.modalhead { padding: 16px 20px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
.modalbody { padding: 20px; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 14px; }
.modalbody > * { flex-shrink: 0; }
.modalfoot { padding: 12px 20px; border-top: 1px solid var(--line); display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; flex-shrink: 0; }
.empty { padding: 26px 14px; border: 1px dashed var(--line-strong); border-radius: 10px; text-align: center; color: var(--muted); font-size: 13px; line-height: 1.85; }
.mobile-switch { display: none; }
.status-text { font-size: 11px; line-height: 1.5; color: var(--muted); }
.nowrap { white-space: nowrap; }
.testresult { max-height: 400px; overflow: auto; }
.assetrow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) 70px auto; gap: 8px; align-items: center; }

@media (min-width: 1550px) {
  .workspace { grid-template-columns: 190px minmax(0, 1fr) minmax(420px, 500px); }
  .editor { padding: 30px 44px; }
}
@media (max-width: 1100px) {
  .workspace { grid-template-columns: 132px minmax(0, 1fr) 330px; }
  .editor { padding: 20px 18px; }
  .sidebar { padding: 18px 7px; }
  .navitem { gap: 7px; padding: 11px 7px; font-size: 13px; }
  .list-editor { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .list-splitter { display: none; }
  .itemlist { flex-direction: row; overflow-x: auto; }
  .preset-block-list { max-height: 140px; }
  .itemlist.lore-request-list { flex-direction: column; max-height: 42vh; max-height: min(42dvh, 420px); }
  .lore-request-list .listitem { min-width: 0; max-width: none; }
  .listitem { min-width: 120px; max-width: 180px; flex-shrink: 0; }
  .topbar { padding: 10px 14px; }
  .toolbar { padding: 8px 14px; }
  .status-text { max-width: 230px; }
}
@media (max-width: 840px) {
  .topbar { min-height: 68px; padding: 10px 14px; gap: 8px; }
  .brand { flex: 0 1 auto; }
  .document-title { flex: 1 1 130px; }
  .header-actions { margin-left: auto; }
  .toolbar { padding: 8px 12px; }
  .toolbar-files, .toolbar-saves { flex: 1 1 auto; }
  .toolbar-saves { margin-left: 0; }
  .workspace { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .sidebar { display: flex; overflow-x: auto; padding: 6px; border-right: 0; border-bottom: 1px solid var(--line); scrollbar-width: none; }
  .sidebar::-webkit-scrollbar { display: none; }
  .sidebar[data-overflow=true] { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 36px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 36px), transparent); }
  .sidebar .eyebrow, .sidefoot, .navnum, .navcount { display: none; }
  .navmeta { margin-left: 4px; }
  .navitem { width: auto; flex-shrink: 0; white-space: nowrap; padding: 10px; margin: 0; }
  .editor { padding: 18px 14px; }
  .conversation { grid-row: 1 / -1; border-left: 0; }
  .mobile-switch { display: flex; gap: 4px; }
  .mobile-switch button[aria-pressed=true] { background: var(--accent-bg); border-color: var(--brand-line); }
  .workspace[data-view=editor] .conversation { display: none; }
  .workspace[data-view=chat] .editor, .workspace[data-view=chat] .sidebar { display: none; }
  .grid2 { grid-template-columns: minmax(0, 1fr); }
  .assetrow { grid-template-columns: minmax(0, 1fr) auto; }
  .assetrow input:nth-child(2) { grid-column: 1 / -1; }
  .bias-row { grid-template-columns: minmax(0, 1fr) 82px auto; }
  .modal-overlay { padding: 10px; }
  .modalbody { padding: 14px; }
  .hero { padding: 18px; }
  .hero h2 { font-size: 20px; }
  .toolbar button { font-size: 12px; min-height: 34px; }
  .chathead { padding: 12px 14px; }
  .brandmark { width: 32px; height: 32px; }
  .topbar h1 { font-size: 16px; }
}
@media (max-height: 650px) {
  .topbar { min-height: 58px; padding: 8px 14px; gap: 8px 12px; }
  .toolbar { padding: 6px 12px; gap: 6px; }
  .toolbar-files, .toolbar-saves { gap: 6px; }
  .chathead { padding: 10px 14px; }
  .composer { padding: 10px 12px; gap: 7px; }
  .composer textarea { min-height: 64px; max-height: 110px; }
  .composer > .muted:last-child { display: none; }
  .jobbar { min-height: 20px; }
}
.mobile-top, .request-settings-toggle, .mobile-prompt, .mobile-clear-chat, .mobile-compact-chat { display: none; }
.request-settings-body { display: flex; flex-direction: column; gap: 8px; }
@media (max-width: 840px) {
  #story-workshop { inset: auto 0 auto; top: var(--workshop-vtop, 0px); height: var(--workshop-vheight, 100dvh); grid-template-rows: auto minmax(0, 1fr); }
  .topbar, .toolbar, .chathead { display: none; }
  .mobile-top { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 6px 10px; background: var(--paper); border-bottom: 1px solid var(--line); }
  .mobile-title { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .mobile-top .document-name { font-size: 13px; }
  .mobile-status { font-size: 11px; line-height: 1.3; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mobile-top button { min-height: 40px; padding: 6px 9px; font-size: 12px; flex-shrink: 0; }
  .mobile-top button[aria-pressed=true] { background: var(--accent-bg); border-color: var(--brand-line); }
  .workspace { grid-row: 2; }
  .messages { padding: 14px 12px; gap: 14px; }
  .composer { display: grid; grid-template-columns: auto auto minmax(0,1fr) auto; grid-template-areas: 'previews previews previews previews' 'filechips filechips filechips filechips' 'input input input input' 'attach files options send' 'mode mode compact clear' 'status status status status'; gap: 6px; padding: 8px 10px max(8px, env(safe-area-inset-bottom)); flex: 0 0 auto; max-height: 52%; }
  .composer > .attach-tray { grid-area: filechips; }
  .composer > .attach-tray:empty { display: none; }
  .composer > .mention-wrap { grid-area: input; display: flex; flex-direction: column; gap: 2px; }
  .composer > .mention-wrap > textarea { width: 100%; min-height: 52px; max-height: 122px; height: 52px; font-size: 16px; line-height: 22px; padding: 5px 9px; resize: none; }
  .composer > .mention-wrap > .char-counter { display: none; }
  .mobile-prompt, .mobile-compact-chat { display: block; }
  .mobile-compact-chat { grid-area: compact; justify-self: end; min-height: 36px; padding: 4px 8px; font-size: 12px; }
  .request-settings { grid-area: options; min-width: 0; }
  .composer > .mode-strip { display: flex; grid-area: mode; align-self: center; min-width: 0; font-size: 11px; line-height: 1.4; }
  .composer > .mode-strip .mode-pill { display: none; }
  .composer > .mode-strip .mode-scope { flex: 1 1 auto; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .request-settings-toggle { display: block; width: 100%; min-height: 40px; padding: 6px; font-size: 12px; }
  .request-settings-body { display: none; }
  .request-settings[data-open=true] .request-settings-body { display: flex; position: fixed; z-index: 12; bottom: calc(100% - var(--workshop-vheight, 100dvh) - var(--workshop-vtop, 0px) + 150px); left: 10px; right: 10px; max-height: 40dvh; overflow: auto; background: var(--paper); border: 1px solid var(--line-strong); border-radius: 12px; padding: 12px; box-shadow: 0 5px 30px rgba(0,0,0,.45); }
  .request-options { grid-template-columns: minmax(0,1fr); }
  .request-options select { min-height: 40px; font-size: 16px; }
  .request-images { display: contents; }
  .request-images > .attach-btns { display: contents; }
  .request-images [data-action="attach-image"] { grid-area: attach; min-height: 40px; padding: 6px 8px; font-size: 12px; }
  .request-images [data-action="attach-file"] { grid-area: files; min-height: 40px; padding: 6px 8px; font-size: 12px; }
  .request-images > .muted { display: none; }
  .request-previews { grid-area: previews; flex-wrap: nowrap !important; overflow-x: auto; max-height: 120px; }
  .request-previews:empty { display: none !important; }
  .request-previews .card { width: 90px !important; flex-shrink: 0; padding: 4px; }
  .request-previews img { height: 48px !important; }
  .request-previews span { display: none; }
  .request-previews button { min-height: 32px; padding: 2px 6px; font-size: 11px; }
  .composer-actions { display: contents; }
  .composer-actions > button { display: none; }
  .composer-actions > [data-action=send-request] { display: block; grid-area: send; min-height: 40px; padding: 6px 12px; }
  .mobile-clear-chat { display: block; grid-area: clear; justify-self: end; min-height: 36px; padding: 4px 8px; font-size: 12px; }
  .composer > .muted { display: none; }
  .composer .jobbar { grid-area: status; min-height: 0; font-size: 11px; }
  #story-workshop[aria-busy=false] .composer .jobbar { display: none; }
  .toast { bottom: auto; top: calc(var(--workshop-vtop, 0px) + 58px); max-width: calc(100vw - 20px); }
  .toast.bad { max-height: 40vh; }
  .mobile-menu-list { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .mobile-menu-list button { min-height: 46px; }
}

.budget-card { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; background: var(--surface); display: flex; flex-direction: column; gap: 6px; font-size: 12px; contain: layout style; }
.budget-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px; }
.budget-stat { border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; background: var(--paper); display: flex; flex-direction: column; gap: 2px; }
.budget-stat strong { font-size: 13px; color: var(--strong); font-family: var(--mono); }
.budget-bar { height: 6px; border-radius: 999px; background: var(--surface-2); overflow: hidden; }
.budget-bar-fill { height: 100%; background: var(--accent); transition: width .2s ease; }
.budget-bar-fill.over { background: var(--err-ink); }
.cbs-local-box { border: 1px solid var(--line); border-radius: 8px; padding: 10px; background: var(--surface); display: flex; flex-direction: column; gap: 8px; }
.sim-trace { display: flex; flex-direction: column; gap: 6px; max-height: 300px; overflow: auto; }
.sim-row { border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; background: var(--paper); font-size: 12px; display: flex; flex-direction: column; gap: 2px; }
.sim-row.active { border-left: 3px solid var(--accent); }
.sim-row.budget { border-left: 3px solid var(--warn-ink); background: var(--warn-bg); }
.sim-row.inactive { opacity: .82; }
.badge-lowlevel { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line-strong); background: var(--surface); color: var(--muted); }
.badge-lowlevel.on { border-color: var(--warn-line); background: var(--warn-bg); color: var(--warn-ink); font-weight: 600; }
.preexport-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; line-height: 1.5; }
.preexport-list li.blocker { color: var(--err-ink); font-weight: 600; }
.emotion-row { display: grid; grid-template-columns: minmax(110px, .8fr) minmax(0, 1.4fr) auto; gap: 6px; align-items: center; }

/* Host DB Reference & Clone Library */
.db-ref-tabs { display: flex; flex-wrap: wrap; gap: 6px; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
.db-ref-tab {
  border: 1px solid var(--line-strong); background: var(--surface); color: var(--ink);
  border-radius: 8px; padding: 6px 11px; min-height: 34px; font-size: 12.5px; font-weight: 600;
}
.db-ref-tab:hover { border-color: var(--accent); color: var(--accent); }
.db-ref-tab.active { background: var(--accent-bg); border-color: var(--accent); color: var(--accent); }
.db-ref-grid { display: grid; grid-template-columns: minmax(170px, .9fr) minmax(0, 1.5fr); gap: 10px; min-height: 220px; }
.db-ref-pane {
  border: 1px solid var(--line); border-radius: 10px; background: var(--surface);
  padding: 8px; display: flex; flex-direction: column; gap: 6px; max-height: 340px; overflow-y: auto; min-width: 0;
}
.db-ref-item {
  border: 1px solid var(--line); border-radius: 8px; background: var(--paper);
  padding: 7px 9px; display: flex; flex-direction: column; gap: 4px; font-size: 12px;
}
.db-ref-item > details > summary { cursor: pointer; font-size: 11px; color: var(--muted); }
.ext-ref-card {
  border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; background: var(--surface);
  display: flex; flex-direction: column; gap: 8px; font-size: 12px; contain: layout style;
}
.ext-ref-row {
  border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; background: var(--paper);
  display: flex; flex-direction: column; gap: 6px;
}
.ext-ref-row.disabled { opacity: .68; }
.ext-ref-row > details > summary { cursor: pointer; font-size: 11.5px; color: var(--muted); }
.ext-ref-badge {
  display: inline-flex; align-items: center; font-size: 10.5px; font-weight: 600;
  padding: 1px 7px; border-radius: 999px; background: var(--accent-bg); color: var(--accent); flex-shrink: 0;
}
.ext-ref-badge.excluded { background: var(--warn-bg); color: var(--warn-ink); }
@media (max-width: 840px) {
  .db-ref-grid { grid-template-columns: minmax(0, 1fr); }
  .db-ref-pane { max-height: 220px; }
}

@media (prefers-reduced-motion: reduce) {
  .spinner { animation-duration: 2s; }
  * { scroll-behavior: auto !important; transition: none !important; }
}
`;
