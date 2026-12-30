// Outcrop Labs // Collective — Minimal Browser Bridge
const TOKEN_KEY = 'collective_session_token';
const PREF_PREFIX = 'collective_';
const THEME_KEY = 'collective_theme';
const enc = new TextEncoder();
const wasmDec = new TextDecoder();

let wasmModule;
let wasm = null;
let lastRecovery = -Infinity;
let streamGeneration = 0;
let activeStream = null;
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
  if (!wasm) return null;
  try {
    return invokeWasm(fnName, inputObj);
  } catch (err) {
    // A trapped Blood instance is retired, including its allocator.
    wasm = null;
    cancelStream();
    showFault(err);
    if (performance.now() - lastRecovery > 5000) {
      lastRecovery = performance.now();
      try { startInstance(); } catch (failure) { showFault(failure); }
    }
    return null;
  }
}

function invokeWasm(fnName, inputObj) {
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
const editableForms = new Set([
  'update_profile', 'update_instance', 'admin_update_user', 'update_key',
  'update_node', 'edit_model', 'playground_defaults',
]);

function isDefaultField(el) {
  if (el.type === 'checkbox' || el.type === 'radio') return el.checked === el.defaultChecked;
  if (el.tagName !== 'SELECT') return el.value === el.defaultValue;
  const option = el.options[el.selectedIndex];
  return option?.defaultSelected || (el.selectedIndex === 0 && !el.querySelector('[selected]'));
}

function captureFormDrafts() {
  const next = new Map();
  for (const key of sectionDrafts) {
    if (draftSnapshots.has(key)) next.set(key, draftSnapshots.get(key));
  }
  for (const form of root.querySelectorAll('form[data-form]')) {
    const key = formIdentity(form);
    if (!key) continue;
    next.delete(key);
    const fields = {};
    const editing = editableForms.has(form.dataset.form);
    for (const el of form.querySelectorAll('input, textarea, select')) {
      if (el.type === 'hidden' || el.dataset.bind) continue;
      const name = el.getAttribute('name');
      if (!name) continue;
      if (el.readOnly || (editing && isDefaultField(el))) continue;
      if (el.type === 'password' && !form.contains(document.activeElement) && form.dataset.form !== 'update_node') continue;
      if (el.type === 'checkbox') {
        fields[name] = el.checked ? '1' : '0';
        continue;
      }
      if (el.type === 'radio') {
        fields[name] = { checked: el.checked };
      } else {
        fields[name] = { value: el.value };
      }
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
    if (form.dataset.form === 'update_node' && form.elements.clear_upstream_api_key) {
      form.elements.upstream_api_key.disabled = form.elements.clear_upstream_api_key.checked;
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
  for (const el of container.querySelectorAll('summary, button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])')) {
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
    const preferred = modal.querySelector('input:not(:disabled):not([readonly]), select:not(:disabled), textarea:not(:disabled), button.btn-primary:not(:disabled)') || focusables[0];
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
    const preferred = focusables.find(el => el.matches('input, select, textarea, button.btn-primary')) || focusables[0];
    if (preferred) preferred.focus({ preventScroll: true });
  }
}

function triggerTransitions(nextSig) {
  document.documentElement.dataset.streaming = nextSig.streaming;
  if (prefersReducedMotion()) {
    prevSig = nextSig;
    return;
  }

  const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const isFirst = prevSig.screen === '';
  if (!isFirst && (prevSig.screen !== nextSig.screen || prevSig.tab !== nextSig.tab)) {
    const content = root.querySelector('.content, .auth-monolith');
    if (content && typeof content.animate === 'function') {
      content.animate(
        [
          { transform: 'translateY(6px)' },
          { transform: 'translateY(0)' },
        ],
        { duration: 160, easing }
      );
    }
  }

  if (nextSig.modal && nextSig.modal !== prevSig.modal) {
    const modal = root.querySelector('.modal');
    if (modal && typeof modal.animate === 'function') {
      modal.animate(
        [
          { transform: 'translateY(-8px)' },
          { transform: 'translateY(0)' },
        ],
        { duration: 140, easing }
      );
    }
  }

  if (nextSig.drawer && nextSig.drawer !== prevSig.drawer) {
    const drawer = root.querySelector('.drawer');
    if (drawer && typeof drawer.animate === 'function') {
      drawer.animate(
        [
          { transform: 'translateX(12px)' },
          { transform: 'translateX(0)' },
        ],
        { duration: 180, easing }
      );
    }
  }

  prevSig = nextSig;
}

function applyFrame(frame, clearFormKey = '') {
  if (!frame) return;
  const disclosures = new Map();
  for (const el of root.querySelectorAll('details[data-disclosure]')) {
    disclosures.set(el.dataset.disclosure, {
      open: el.open, focused: document.activeElement === el.querySelector('summary'),
    });
  }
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
  for (const el of root.querySelectorAll('details[data-disclosure]')) {
    const saved = disclosures.get(el.dataset.disclosure);
    if (saved) {
      el.open = saved.open;
      if (saved.focused) el.querySelector('summary').focus({ preventScroll: true });
    }
  }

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
  if (ev.kind === 'action' && ['clear_chat', 'stop_stream', 'logout'].includes(ev.name)) cancelStream();
  const frame = callWasm('ui_event', ev);
  if (!frame) return;
  const acceptedChat =
    ev.kind === 'submit' &&
    ev.name === 'playground_send' &&
    Array.isArray(frame.cmds) &&
    frame.cmds.some((c) => c.kind === 'stream_chat');
  const savedDefaults = ev.name === 'playground_defaults' && frame.cmds.some(c => c.kind === 'save_pref');
  applyFrame(frame, acceptedChat ? 'playground_send|' : savedDefaults ? 'playground_defaults|' : '');
}

function sendResponse(tag, status, body) {
  let clearKey = '';
  if (status >= 200 && status < 300) {
    if (['update_profile', 'change_password', 'update_instance'].includes(tag)) {
      clearKey = `${tag}|`;
    } else if (tag === 'node_updated') {
      clearKey = 'update_node|';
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
  const instance = wasm;
  if (cmd.kind === 'save_token') {
    cancelStream();
    safeStorageSet(TOKEN_KEY, cmd.text || '');
    return;
  }
  if (cmd.kind === 'clear_token') {
    cancelStream();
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
    setTimeout(() => instance === wasm && sendEvent({ kind: 'action', name: 'clear_toast', arg: seq, value: '', fields: {} }), 3600);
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
      if (instance !== wasm || tok !== safeStorageGet(TOKEN_KEY)) return;
      sendResponse(cmd.tag, res.status, text);
    } catch (err) {
      if (instance !== wasm || tok !== safeStorageGet(TOKEN_KEY)) return;
      sendResponse(cmd.tag, 0, JSON.stringify({ message: String(err) }));
    }
    return;
  }
  if (cmd.kind === 'stream_chat') {
    await runStreamChat(cmd);
  }
}

function cancelStream() {
  streamGeneration++;
  activeStream?.abort();
  activeStream = null;
}

function chatError(data) {
  const error = data?.error ?? data;
  return typeof error === 'string' ? error : error?.message || 'Request failed';
}

async function runStreamChat(cmd) {
  cancelStream();
  const generation = streamGeneration;
  const controller = new AbortController();
  activeStream = controller;
  const tok = safeStorageGet(TOKEN_KEY);
  const current = () => generation === streamGeneration && tok === safeStorageGet(TOKEN_KEY);
  const headers = { 'Content-Type': 'application/json' };
  if (tok) headers.Authorization = `Bearer ${tok}`;
  const t0 = performance.now();
  try {
    const res = await fetch(cmd.url, { method: 'POST', headers, body: cmd.body, signal: controller.signal });
    if (!current()) return;
    const node = res.headers.get('X-Collective-Node') || '';
    if (!res.ok) {
      let message = await res.text();
      try { message = chatError(JSON.parse(message)); } catch (_) {}
      throw new Error(`HTTP ${res.status}: ${message || res.statusText}`);
    }

    let received = false;
    const emit = data => {
      if (!current()) return;
      if (data?.error) throw new Error(chatError(data));
      const choice = data?.choices?.[0];
      const part = choice?.delta ?? choice?.message;
      const content = part?.content ?? choice?.text ?? '';
      const reasoning = part?.reasoning_content ?? part?.reasoning ?? '';
      const value = typeof content === 'string' ? content : '';
      const trace = typeof reasoning === 'string' ? reasoning : '';
      if (value || trace) {
        received = true;
        sendEvent({ kind: 'stream_chunk', arg: node, value, fields: { reasoning: trace } });
      }
    };

    if (res.headers.get('Content-Type')?.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      read: while (current()) {
        const { done, value } = await reader.read();
        if (!current()) return;
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split('\n');
        buffer = done ? '' : lines.pop();
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') {
            reader.cancel().catch(() => {});
            break read;
          }
          if (payload) emit(JSON.parse(payload));
        }
        if (done) break;
      }
    } else {
      emit(await res.json());
    }
    if (current()) {
      if (!received) throw new Error('The model returned an empty response');
      const elapsed = Math.round(performance.now() - t0);
      sendEvent({ kind: 'stream_done', arg: node, value: String(elapsed) });
    }
  } catch (err) {
    if (current()) {
      controller.abort();
      sendEvent({ kind: 'stream_error', value: err.message || String(err) });
    }
  } finally {
    if (activeStream === controller) activeStream = null;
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
  if (ev.target.name === 'clear_upstream_api_key') {
    ev.target.form.elements.upstream_api_key.disabled = ev.target.checked;
    return;
  }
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
  if (form.dataset.form === 'playground_send') {
    if (!form.querySelector('button[type="submit"]:enabled')) return;
    const params = root.querySelector('.pg-params');
    if (params && !params.reportValidity()) return;
  }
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

function showFault(err) {
  const screen = document.createElement('div');
  screen.className = 'boot-screen';
  const mark = document.createElement('div');
  mark.className = 'boot-mark';
  mark.textContent = `Relay fault · ${String(err)}`;
  screen.append(mark);
  root.replaceChildren(screen);
}

function startInstance() {
  draftSnapshots.clear();
  const instance = new WebAssembly.Instance(wasmModule, {});
  if (typeof instance.exports.__wasm_call_ctors === 'function') {
    instance.exports.__wasm_call_ctors();
  }
  handle = instance.exports.ui_create();
  wasm = instance;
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

async function boot() {
  const res = await fetch('/assets/collective_ui.wasm');
  if (!res.ok) throw new Error(`Could not load the UI (HTTP ${res.status})`);
  wasmModule = await WebAssembly.compile(await res.arrayBuffer());
  startInstance();
}

window.addEventListener('storage', ev => {
  if ((ev.key === TOKEN_KEY || ev.key === null) && ev.storageArea === localStorage) {
    cancelStream();
    location.reload();
  }
});

boot().catch(showFault);
