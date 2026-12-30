// Outcrop Labs // Collective — Minimal Browser Bridge
const TOKEN_KEY = 'collective_session_token';
const PREF_PREFIX = 'collective_';
const THEME_KEY = 'collective_theme';
const enc = new TextEncoder();
const wasmDec = new TextDecoder();

let wasm = null;
let handle = 0n;
let prevSig = {
  screen: '',
  tab: '',
  modal: '',
  drawer: '',
  streaming: '0',
};
let draftSnapshots = new Map();
let modalReturnTarget = null;
let drawerReturnTarget = null;

const root = document.getElementById('app');

function safeStorageGet(key, fallback = '') {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch (_) {
    return fallback;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (_) {}
}

function safeStorageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch (_) {}
}

function prefersReducedMotion() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (_) {
    return false;
  }
}

function currentTheme() {
  const t = document.documentElement.dataset.theme;
  return t === 'light' ? 'light' : 'dark';
}

function syncThemeControls() {
  const theme = currentTheme();
  for (const btn of root.querySelectorAll('[data-theme-choice]')) {
    const active = btn.dataset.themeChoice === theme;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function setTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;
  safeStorageSet(THEME_KEY, next);
  syncThemeControls();
}

function formIdentity(form) {
  if (!form || !form.dataset || !form.dataset.form) return '';
  return `${form.dataset.form}|${form.dataset.arg || ''}`;
}

function callWasm(fnName, inputObj) {
  const e = wasm.exports;
  let inPtr = 0;
  let inLen = 0;
  if (inputObj !== null) {
    const bytes = enc.encode(JSON.stringify(inputObj));
    inLen = bytes.length;
    inPtr = e.blood_alloc(inLen, 16) >>> 0;
    new Uint8Array(e.memory.buffer, inPtr, inLen).set(bytes);
  }

  let outCap = 262144;
  let outPtr = e.blood_alloc(outCap, 16) >>> 0;
  let needed = inputObj !== null
    ? (e[fnName](handle, inPtr, inLen, outPtr, outCap) >>> 0)
    : (e[fnName](handle, outPtr, outCap) >>> 0);

  if (needed > outCap) {
    e.blood_free(outPtr, outCap);
    if (typeof e.ui_read_cached !== 'function') {
      if (inPtr !== 0) e.blood_free(inPtr, inLen);
      throw new Error('Incompatible UI bundle: missing ui_read_cached');
    }
    outCap = needed + 4096;
    outPtr = e.blood_alloc(outCap, 16) >>> 0;
    needed = e.ui_read_cached(handle, outPtr, outCap) >>> 0;
  }

  const outJson = wasmDec.decode(new Uint8Array(e.memory.buffer, outPtr, needed));
  e.blood_free(outPtr, outCap);
  if (inPtr !== 0) e.blood_free(inPtr, inLen);
  return JSON.parse(outJson);
}

// Keep non-secret edits while their tab panel is unmounted.
const sectionDrafts = new Set(['update_profile|', 'playground_defaults|', 'update_instance|']);

function captureFormDrafts() {
  const next = new Map();
  for (const key of sectionDrafts) {
    if (draftSnapshots.has(key)) next.set(key, draftSnapshots.get(key));
  }
  for (const form of root.querySelectorAll('form[data-form]')) {
    const key = formIdentity(form);
    if (!key) continue;
    next.delete(key);
    const fields = { ...(draftSnapshots.get(key) || {}) };
    for (const el of form.querySelectorAll('input, textarea, select')) {
      if (el.type === 'hidden' || el.dataset.bind) continue;
      const name = el.getAttribute('name');
      if (!name) continue;
      if (el.type === 'checkbox') {
        fields[name] = el.checked ? '1' : '0';
        continue;
      }
      // Follow the latest server values unless the user has a local edit.
      if (form.matches('[data-form="update_profile"], [data-form="update_instance"], [data-form="admin_update_user"], [data-form="update_key"]') && el.value === el.defaultValue) {
        delete fields[name];
        continue;
      }
      if (el.type === 'password' && !form.contains(document.activeElement)) continue;
      if (el.type === 'radio') {
        fields[name] = { checked: el.checked };
      } else {
        fields[name] = { value: el.value };
      }
    }
    for (const cb of form.querySelectorAll('input[type="checkbox"][name]')) {
      if (cb.dataset && cb.dataset.bind) continue;
      const name = cb.getAttribute('name');
      if (!name) continue;
      fields[name] = cb.checked ? '1' : '0';
    }
    if (Object.keys(fields).length > 0) {
      next.set(key, fields);
    }
  }
  return next;
}

function restoreFormDrafts(snapshot, activeFormKey, activeFieldName, selStart, selEnd, clearFormKey = '') {
  const presentKeys = new Set();
  if (clearFormKey) snapshot.delete(clearFormKey);
  for (const form of root.querySelectorAll('form[data-form]')) {
    const key = formIdentity(form);
    if (!key) continue;
    presentKeys.add(key);
    if (clearFormKey && (key === clearFormKey || (clearFormKey.endsWith('|') && key.startsWith(clearFormKey)))) {
      snapshot.delete(key);
      continue;
    }
    const saved = snapshot.get(key) || {};
    for (const el of form.querySelectorAll('input, textarea, select')) {
      if (el.dataset && el.dataset.bind) continue;
      const name = el.getAttribute('name');
      if (!name || !(name in saved)) continue;
      const entry = saved[name];
      if (el.type === 'checkbox') {
        const val = typeof entry === 'string'
          ? entry
          : (entry && typeof entry.value === 'string' ? entry.value : (entry && typeof entry.checked === 'boolean' ? (entry.checked ? '1' : '0') : null));
        if (val !== null) el.checked = val === '1';
      } else if (el.type === 'radio') {
        if (entry && typeof entry.checked === 'boolean') el.checked = entry.checked;
      } else if (typeof entry === 'string') {
        el.value = entry;
      } else if (entry && typeof entry.value === 'string') {
        el.value = entry.value;
      }
    }
    if (key === activeFormKey && activeFieldName) {
      const target = form.querySelector(`[name="${CSS.escape(activeFieldName)}"]`);
      if (target) {
        target.focus({ preventScroll: true });
        if (selStart !== null && typeof target.setSelectionRange === 'function') {
          try {
            target.setSelectionRange(selStart, selEnd !== null ? selEnd : selStart);
          } catch (_) {}
        }
      }
    }
  }
  for (const k of snapshot.keys()) {
    if (!presentKeys.has(k) && !sectionDrafts.has(k)) {
      snapshot.delete(k);
    }
  }
  return snapshot;
}

function selectorForTrigger(el) {
  if (!el || !el.dataset || !el.dataset.action) return null;
  const action = CSS.escape(el.dataset.action);
  const arg = el.dataset.arg;
  const argSel = arg !== undefined && arg !== '' ? `[data-arg="${CSS.escape(arg)}"]` : '';
  return `button[data-action="${action}"]${argSel}`;
}

function getFocusableElements(container) {
  if (!container) return [];
  const list = [];
  for (const el of container.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])')) {
    if (el.offsetParent === null && el.getClientRects().length === 0) continue;
    list.push(el);
  }
  return list;
}

function focusReturnTarget(selector, scope) {
  if (!selector || !scope) return false;
  const target = scope.querySelector(selector);
  if (target && typeof target.focus === 'function' && !target.disabled) {
    target.focus({ preventScroll: true });
    return true;
  }
  return false;
}

function syncOverlayFocus(beforeSig, nextSig) {
  const shell = root.querySelector('.shell');
  const drawerBackdrop = root.querySelector('[data-backdrop="drawer"]');
  const drawer = root.querySelector('.drawer');
  const modal = root.querySelector('.modal');

  if (shell) shell.inert = Boolean(modal || drawer);
  if (drawerBackdrop) drawerBackdrop.inert = Boolean(modal);

  const topOverlay = modal || drawer;
  if (nextSig.modal && nextSig.modal !== beforeSig.modal) {
    const focusables = getFocusableElements(modal);
    const preferred = modal.querySelector('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button.btn-primary:not(:disabled)') || focusables[0];
    if (preferred) preferred.focus({ preventScroll: true });
    return;
  }

  if (beforeSig.modal && !nextSig.modal) {
    const scope = drawer || root;
    if (!focusReturnTarget(modalReturnTarget, scope) && drawer) {
      const focusables = getFocusableElements(drawer);
      if (focusables[0]) focusables[0].focus({ preventScroll: true });
    }
    modalReturnTarget = null;
    return;
  }

  if (beforeSig.drawer && !nextSig.drawer && !nextSig.modal) {
    focusReturnTarget(drawerReturnTarget, root);
    drawerReturnTarget = null;
    return;
  }

  if (topOverlay && !topOverlay.contains(document.activeElement)) {
    const focusables = getFocusableElements(topOverlay);
    const preferred = topOverlay.querySelector('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button.btn-primary:not(:disabled)') || focusables[0];
    if (preferred) preferred.focus({ preventScroll: true });
  }
}

function triggerTransitions(nextSig) {
  document.documentElement.dataset.streaming = nextSig.streaming;
  if (prefersReducedMotion()) {
    prevSig = nextSig;
    return;
  }

  const isFirst = prevSig.screen === '';
  if (!isFirst && (prevSig.screen !== nextSig.screen || prevSig.tab !== nextSig.tab)) {
    const content = root.querySelector('.content, .auth-monolith');
    if (content && typeof content.animate === 'function') {
      content.animate(
        [
          { transform: 'translateY(6px)' },
          { transform: 'translateY(0)' },
        ],
        { duration: 160, easing: 'ease-out' }
      );
    }
  }

  if (nextSig.modal && nextSig.modal !== prevSig.modal) {
    const modal = root.querySelector('.modal');
    if (modal && typeof modal.animate === 'function') {
      modal.animate(
        [
          { transform: 'translateY(-10px)' },
          { transform: 'translateY(0)' },
        ],
        { duration: 140, easing: 'cubic-bezier(0.2, 0.9, 0.2, 1)' }
      );
    }
  }

  if (nextSig.drawer && nextSig.drawer !== prevSig.drawer) {
    const drawer = root.querySelector('.drawer');
    if (drawer && typeof drawer.animate === 'function') {
      drawer.animate(
        [
          { transform: 'translateX(28px)' },
          { transform: 'translateX(0)' },
        ],
        { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
    }
  }

  prevSig = nextSig;
}

function applyFrame(frame, clearFormKey = '') {
  const prevWinY = window.scrollY;
  const scrollMap = {};
  const bottomStickMap = {};
  const msgCountBefore = root.querySelectorAll('.msg').length;

  for (const el of root.querySelectorAll('[data-scroll-id]')) {
    const sid = el.dataset.scrollId;
    scrollMap[sid] = { top: el.scrollTop, left: el.scrollLeft };
    if (el.dataset.autoscroll === 'bottom') {
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      bottomStickMap[sid] = dist < 80;
    }
  }

  const active = document.activeElement;
  const activeAction = active?.matches('button:focus-visible') ? selectorForTrigger(active) : null;
  const activeBind = active && active.dataset ? active.dataset.bind : null;
  const activeForm = active && active.closest ? active.closest('form[data-form]') : null;
  const activeFormKey = activeForm ? formIdentity(activeForm) : '';
  const activeFieldName = !activeBind && active && active.getAttribute ? active.getAttribute('name') : null;
  const selStart = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
  const selEnd = active && typeof active.selectionEnd === 'number' ? active.selectionEnd : null;

  const captured = captureFormDrafts();

  // Only #app's children restart on redraw. Plate and cursor cycles divide 24 s.
  root.style.setProperty('--anim-offset', `-${Math.floor(performance.now() % 24000)}ms`);

  root.innerHTML = frame.html;

  window.scrollTo(0, prevWinY);
  const msgCountAfter = root.querySelectorAll('.msg').length;
  for (const el of root.querySelectorAll('[data-scroll-id]')) {
    const sid = el.dataset.scrollId;
    const savedScroll = scrollMap[sid];
    if (el.dataset.autoscroll === 'bottom') {
      if (!savedScroll || msgCountAfter > msgCountBefore || bottomStickMap[sid]) {
        el.scrollTop = el.scrollHeight;
      } else {
        el.scrollTop = savedScroll.top;
      }
      el.scrollLeft = savedScroll ? savedScroll.left : 0;
    } else if (savedScroll !== undefined) {
      el.scrollTop = savedScroll.top;
      el.scrollLeft = savedScroll.left;
    }
  }

  if (activeBind) {
    const el = root.querySelector(`[data-bind="${CSS.escape(activeBind)}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      if (selStart !== null && typeof el.setSelectionRange === 'function') {
        try {
          el.setSelectionRange(selStart, selEnd !== null ? selEnd : selStart);
        } catch (_) {}
      }
    }
  }

  draftSnapshots = restoreFormDrafts(captured, activeFormKey, activeFieldName, selStart, selEnd, clearFormKey);

  syncThemeControls();

  const appRoot = root.querySelector('.app-root');
  const nextSig = {
    screen: (appRoot && appRoot.dataset.screen) || '',
    tab: (appRoot && appRoot.dataset.tab) || '',
    modal: (appRoot && appRoot.dataset.modal) || '',
    drawer: (appRoot && appRoot.dataset.drawer) || '',
    streaming: (appRoot && appRoot.dataset.streaming) || '0',
  };
  const beforeSig = prevSig;
  triggerTransitions(nextSig);
  if (activeAction && beforeSig.modal === nextSig.modal && beforeSig.drawer === nextSig.drawer) {
    focusReturnTarget(activeAction, root);
  }
  syncOverlayFocus(beforeSig, nextSig);

  for (const cmd of frame.cmds || []) {
    runCommand(cmd);
  }
}

function sendEvent(ev) {
  const frame = callWasm('ui_event', ev);
  const acceptedChat =
    ev.kind === 'submit' &&
    ev.name === 'playground_send' &&
    Array.isArray(frame.cmds) &&
    frame.cmds.some((c) => c.kind === 'stream_chat');
  applyFrame(frame, acceptedChat ? 'playground_send|' : '');
}

function sendResponse(tag, status, body) {
  let clearKey = '';
  if (status >= 200 && status < 300) {
    if (['update_profile', 'change_password', 'update_instance'].includes(tag)) {
      clearKey = `${tag}|`;
    } else if (tag === 'user_updated') {
      clearKey = 'admin_update_user|';
    } else if (tag === 'user_password_reset') {
      clearKey = 'admin_reset_password|';
    } else if (tag === 'key_updated' || tag === 'key_rotated') {
      clearKey = 'update_key|';
    }
  }
  applyFrame(callWasm('ui_response', { tag, status, body }), clearKey);
}

async function runCommand(cmd) {
  if (cmd.kind === 'save_token') {
    safeStorageSet(TOKEN_KEY, cmd.text || '');
    return;
  }
  if (cmd.kind === 'clear_token') {
    safeStorageRemove(TOKEN_KEY);
    draftSnapshots = new Map();
    return;
  }
  if (cmd.kind === 'save_pref') {
    safeStorageSet(PREF_PREFIX + cmd.tag, cmd.text);
    return;
  }
  if (cmd.kind === 'load_playground') {
    // On boot or sign-in, wait for the authenticated user ID before reading defaults.
    sendEvent({ kind: 'load_playground', value: safeStorageGet(PREF_PREFIX + cmd.tag, '{}') });
    return;
  }
  if (cmd.kind === 'toast_timer') {
    const seq = cmd.tag || '';
    setTimeout(() => sendEvent({ kind: 'action', name: 'clear_toast', arg: seq, value: '', fields: {} }), 3600);
    return;
  }
  if (cmd.kind === 'copy') {
    try { await navigator.clipboard.writeText(cmd.text || ''); } catch (_) {}
    return;
  }
  if (cmd.kind === 'fetch') {
    const headers = { 'Content-Type': 'application/json' };
    const tok = safeStorageGet(TOKEN_KEY, '');
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
    try {
      const res = await fetch(cmd.url, {
        method: cmd.method || 'GET',
        headers,
        body: cmd.body ? cmd.body : undefined,
      });
      const text = await res.text();
      if (tok && tok !== safeStorageGet(TOKEN_KEY)) return;
      sendResponse(cmd.tag, res.status, text);
    } catch (err) {
      sendResponse(cmd.tag, 0, JSON.stringify({ message: String(err) }));
    }
    return;
  }
  if (cmd.kind === 'stream_chat') {
    await runStreamChat(cmd);
  }
}

async function runStreamChat(cmd) {
  const headers = { 'Content-Type': 'application/json' };
  const tok = safeStorageGet(TOKEN_KEY, '');
  if (tok) headers['Authorization'] = `Bearer ${tok}`;
  const t0 = performance.now();
  try {
    const res = await fetch(cmd.url, { method: 'POST', headers, body: cmd.body });
    const nodeName = res.headers.get('X-Collective-Node') || '';
    if (!res.ok) {
      const errText = await res.text();
      sendEvent({ kind: 'stream_error', value: `HTTP ${res.status}: ${errText}`, name: '', arg: '', fields: {} });
      return;
    }
    const ct = res.headers.get('Content-Type') || '';
    if (ct.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const streamDec = new TextDecoder();
      let buf = '';
      const processSseLine = (rawLine) => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const obj = JSON.parse(payload);
          const delta = obj.choices?.[0]?.delta?.content || obj.choices?.[0]?.text || '';
          if (delta) sendEvent({ kind: 'stream_chunk', name: '', arg: nodeName, value: delta, fields: {} });
        } catch (_) {}
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buf += streamDec.decode();
          break;
        }
        buf += streamDec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const rawLine of lines) {
          processSseLine(rawLine);
        }
      }
      if (buf.trim()) {
        processSseLine(buf);
      }
      const elapsed = Math.round(performance.now() - t0);
      sendEvent({ kind: 'stream_done', name: '', arg: nodeName, value: String(elapsed), fields: {} });
    } else {
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content || data.choices?.[0]?.text || JSON.stringify(data);
      const elapsed = Math.round(performance.now() - t0);
      sendEvent({ kind: 'stream_chunk', name: '', arg: nodeName, value: content, fields: {} });
      sendEvent({ kind: 'stream_done', name: '', arg: nodeName, value: String(elapsed), fields: {} });
    }
  } catch (err) {
    sendEvent({ kind: 'stream_error', name: '', arg: '', value: String(err), fields: {} });
  }
}

root.addEventListener('click', (ev) => {
  // Appearance switcher stays purely client-side without redrawing Blood state
  const themeBtn = ev.target && ev.target.closest ? ev.target.closest('[data-theme-choice]') : null;
  if (themeBtn) {
    ev.preventDefault();
    ev.stopPropagation();
    setTheme(themeBtn.dataset.themeChoice || 'dark');
    return;
  }

  // Backdrop click-outside dismisses modal or drawer
  if (ev.target && ev.target.dataset && ev.target.dataset.backdrop) {
    const kind = ev.target.dataset.backdrop;
    sendEvent({ kind: 'action', name: kind === 'drawer' ? 'close_drawer' : 'close_modal', arg: '', value: '', fields: {} });
    return;
  }

  const btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
  if (!btn) return;
  ev.preventDefault();
  ev.stopPropagation();
  const action = btn.dataset.action || '';
  if (action === 'open_modal' || action === 'open_modal_arg' || action === 'confirm_delete') {
    modalReturnTarget = selectorForTrigger(btn);
  } else if (action === 'select_node' || action === 'select_model' || action === 'select_user' || action === 'select_key') {
    drawerReturnTarget = selectorForTrigger(btn);
  }
  sendEvent({
    kind: 'action',
    name: action,
    arg: btn.dataset.arg || '',
    value: '',
    fields: {},
  });
});

root.addEventListener('input', (ev) => {
  const el = ev.target && ev.target.closest ? ev.target.closest('[data-bind]') : null;
  if (!el || el.tagName === 'SELECT') return;
  sendEvent({ kind: 'input', name: el.dataset.bind || '', arg: '', value: el.value || '', fields: {} });
});

root.addEventListener('change', (ev) => {
  const el = ev.target && ev.target.closest ? ev.target.closest('[data-bind]') : null;
  // Replacing a focused text input can fire change during the input redraw.
  // Its value already went through the input handler above.
  if (!el || el.tagName !== 'SELECT') return;
  sendEvent({ kind: 'change', name: el.dataset.bind || '', arg: '', value: el.value || '', fields: {} });
});

root.addEventListener('submit', (ev) => {
  const form = ev.target && ev.target.closest ? ev.target.closest('form[data-form]') : null;
  if (!form) return;
  ev.preventDefault();
  const fkey = formIdentity(form);
  const saved = draftSnapshots.get(fkey);
  const fields = {};
  if (saved) {
    for (const [k, snap] of Object.entries(saved)) {
      if (typeof snap === 'string') {
        fields[k] = snap;
      } else if (snap && typeof snap.value === 'string') {
        fields[k] = snap.value;
      }
    }
  }
  const fd = new FormData(form);
  for (const [k, v] of fd.entries()) {
    fields[k] = String(v);
  }
  // Explicitly serialize every named checkbox AFTER FormData & draft merge
  // so unchecked checkboxes are always "0" and never dropped or resurrected.
  for (const cb of form.querySelectorAll('input[type="checkbox"][name]')) {
    const name = cb.getAttribute('name');
    if (!name) continue;
    fields[name] = cb.checked ? '1' : '0';
  }
  if (form.dataset.form === 'create_node' && fields.connection_mode === 'tunnel') {
    delete fields.upstream_api_key;
  }
  sendEvent({
    kind: 'submit',
    name: form.dataset.form || '',
    arg: form.dataset.arg || '',
    value: '',
    fields,
  });
});

document.addEventListener('keydown', (ev) => {
  const tab = ev.target.closest?.('.inline-tabs [role="tab"]');
  if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
    ev.preventDefault();
    const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
    const step = ev.key === 'ArrowLeft' ? -1 : 1;
    const index = ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1
      : (tabs.indexOf(tab) + step + tabs.length) % tabs.length;
    tabs[index].focus();
    tabs[index].click();
    return;
  }
  if (ev.key === 'Tab') {
    const topOverlay = root.querySelector('.modal') || root.querySelector('.drawer');
    if (topOverlay) {
      const focusables = getFocusableElements(topOverlay);
      if (focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (!topOverlay.contains(active)) {
          ev.preventDefault();
          (ev.shiftKey ? last : first).focus({ preventScroll: true });
        } else if (ev.shiftKey && active === first) {
          ev.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!ev.shiftKey && active === last) {
          ev.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
      return;
    }
  }
  if (ev.key === 'Escape') {
    if (root.querySelector('[data-backdrop="modal"]')) {
      sendEvent({ kind: 'action', name: 'close_modal', arg: '', value: '', fields: {} });
    } else if (root.querySelector('[data-backdrop="drawer"]')) {
      sendEvent({ kind: 'action', name: 'close_drawer', arg: '', value: '', fields: {} });
    }
    return;
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
    const form = ev.target && ev.target.closest ? ev.target.closest('form[data-form="playground_send"]') : null;
    if (form) {
      ev.preventDefault();
      form.requestSubmit();
    }
    return;
  }
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
    if (ev.shiftKey && ev.key === 'A') {
      sendEvent({ kind: 'action', name: 'toggle_mode', arg: '', value: '', fields: {} });
    } else if (ev.shiftKey && ev.key === 'T') {
      setTheme(currentTheme() === 'light' ? 'dark' : 'light');
    }
  }
});

async function boot() {
  const res = await fetch('/assets/collective_ui.wasm');
  const bytes = await res.arrayBuffer();
  const inst = await WebAssembly.instantiate(bytes, {});
  wasm = inst.instance;
  if (typeof wasm.exports.__wasm_call_ctors === 'function') {
    wasm.exports.__wasm_call_ctors();
  }
  handle = wasm.exports.ui_create();
  const savedToken = safeStorageGet(TOKEN_KEY, '');
  const advPref = safeStorageGet(PREF_PREFIX + 'advanced_mode', '0');
  sendEvent({
    kind: 'boot',
    name: '',
    arg: window.location.origin,
    value: savedToken,
    fields: { advanced_mode: advPref },
  });
}

boot().catch((err) => {
  root.innerHTML = `<div class="boot-screen"><div class="boot-plate"><div class="boot-mark">RELAY FAULT: ${String(err)}</div></div></div>`;
});
