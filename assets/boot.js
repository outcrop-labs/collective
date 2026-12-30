// Outcrop Labs // Collective — Minimal Browser Bridge
const TOKEN_KEY = 'collective_session_token';
const ADV_KEY = 'collective_advanced_mode';
const enc = new TextEncoder();
const dec = new TextDecoder();

let wasm = null;
let handle = 0n;
const root = document.getElementById('app');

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

  let outCap = 65536;
  let outPtr = e.blood_alloc(outCap, 16) >>> 0;
  let needed = inputObj !== null
    ? (e[fnName](handle, inPtr, inLen, outPtr, outCap) >>> 0)
    : (e[fnName](handle, outPtr, outCap) >>> 0);

  if (needed > outCap) {
    e.blood_free(outPtr, outCap);
    outCap = needed + 2048;
    outPtr = e.blood_alloc(outCap, 16) >>> 0;
    needed = inputObj !== null
      ? (e[fnName](handle, inPtr, inLen, outPtr, outCap) >>> 0)
      : (e[fnName](handle, outPtr, outCap) >>> 0);
  }

  const outJson = dec.decode(new Uint8Array(e.memory.buffer, outPtr, needed));
  e.blood_free(outPtr, outCap);
  if (inPtr !== 0) e.blood_free(inPtr, inLen);
  return JSON.parse(outJson);
}

function applyFrame(frame) {
  const prevWinY = window.scrollY;
  const scrollMap = {};
  for (const el of root.querySelectorAll('[data-scroll-id]')) {
    scrollMap[el.dataset.scrollId] = el.scrollTop;
  }

  const active = document.activeElement;
  const activeBind = active && active.dataset ? active.dataset.bind : null;
  const selStart = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;

  root.innerHTML = frame.html;

  window.scrollTo(0, prevWinY);
  for (const el of root.querySelectorAll('[data-scroll-id]')) {
    if (el.dataset.autoscroll === 'bottom') {
      el.scrollTop = el.scrollHeight;
    } else if (scrollMap[el.dataset.scrollId] !== undefined) {
      el.scrollTop = scrollMap[el.dataset.scrollId];
    }
  }

  if (activeBind) {
    const el = root.querySelector(`[data-bind="${activeBind}"]`);
    if (el) {
      el.focus();
      if (selStart !== null && typeof el.setSelectionRange === 'function') {
        el.setSelectionRange(selStart, selStart);
      }
    }
  }

  for (const cmd of frame.cmds || []) {
    runCommand(cmd);
  }
}

function sendEvent(ev) {
  applyFrame(callWasm('ui_event', ev));
}

function sendResponse(tag, status, body) {
  applyFrame(callWasm('ui_response', { tag, status, body }));
}

async function runCommand(cmd) {
  if (cmd.kind === 'save_token') {
    localStorage.setItem(TOKEN_KEY, cmd.text || '');
    return;
  }
  if (cmd.kind === 'clear_token') {
    localStorage.removeItem(TOKEN_KEY);
    return;
  }
  if (cmd.kind === 'save_pref') {
    if (cmd.tag === 'advanced_mode') localStorage.setItem(ADV_KEY, cmd.text || '0');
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
    const tok = localStorage.getItem(TOKEN_KEY) || '';
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
    try {
      const res = await fetch(cmd.url, {
        method: cmd.method || 'GET',
        headers,
        body: cmd.body ? cmd.body : undefined,
      });
      const text = await res.text();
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
  const tok = localStorage.getItem(TOKEN_KEY) || '';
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
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const obj = JSON.parse(payload);
            const delta = obj.choices?.[0]?.delta?.content || obj.choices?.[0]?.text || '';
            if (delta) sendEvent({ kind: 'stream_chunk', name: '', arg: nodeName, value: delta, fields: {} });
          } catch (_) {}
        }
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
  // Backdrop click-outside dismisses modal or drawer
  if (ev.target && ev.target.dataset && ev.target.dataset.backdrop) {
    const kind = ev.target.dataset.backdrop;
    sendEvent({ kind: 'action', name: kind === 'drawer' ? 'close_drawer' : 'close_modal', arg: '', value: '', fields: {} });
    return;
  }
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  ev.preventDefault();
  ev.stopPropagation();
  sendEvent({
    kind: 'action',
    name: btn.dataset.action || '',
    arg: btn.dataset.arg || '',
    value: '',
    fields: {},
  });
});

root.addEventListener('input', (ev) => {
  const el = ev.target.closest('[data-bind]');
  if (!el || el.tagName === 'SELECT') return;
  sendEvent({ kind: 'input', name: el.dataset.bind || '', arg: '', value: el.value || '', fields: {} });
});

root.addEventListener('change', (ev) => {
  const el = ev.target.closest('[data-bind]');
  if (!el) return;
  sendEvent({ kind: 'change', name: el.dataset.bind || '', arg: '', value: el.value || '', fields: {} });
});

root.addEventListener('submit', (ev) => {
  const form = ev.target.closest('form[data-form]');
  if (!form) return;
  ev.preventDefault();
  const fd = new FormData(form);
  const fields = {};
  for (const [k, v] of fd.entries()) {
    fields[k] = String(v);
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
  if (ev.shiftKey && ev.key === 'A' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      sendEvent({ kind: 'action', name: 'toggle_mode', arg: '', value: '', fields: {} });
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
  const savedToken = localStorage.getItem(TOKEN_KEY) || '';
  const advPref = localStorage.getItem(ADV_KEY) || '0';
  sendEvent({
    kind: 'boot',
    name: '',
    arg: window.location.origin,
    value: savedToken,
    fields: { advanced_mode: advPref },
  });
}

boot().catch((err) => {
  root.innerHTML = `<div class="boot-screen"><div class="boot-mark">Failed to load: ${String(err)}</div></div>`;
});
