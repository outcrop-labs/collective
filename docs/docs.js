'use strict';

(function () {
  const THEME_KEY = 'collective_theme';
  const MOBILE_BREAKPOINT = 1024;

  const html = document.documentElement;
  const body = document.body;
  const sidebar = document.getElementById('docs-sidebar');
  const menuToggle = document.getElementById('menu-toggle');
  const drawerVeil = document.getElementById('drawer-veil');
  const searchInput = document.getElementById('doc-search');
  const searchClear = document.getElementById('search-clear');
  const searchKbd = document.getElementById('search-kbd');
  const searchMeta = document.getElementById('search-meta');
  const searchResults = document.getElementById('search-results');
  const headerSearchTrigger = document.getElementById('header-search-trigger');
  const copyAnnouncer = document.getElementById('copy-announcer');

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function isTypingElement(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /* =========================================================================
     1. Dual Theme Switcher (Night Shift / People's Press + Shift+T)
     ========================================================================= */
  const themeButtons = Array.from(document.querySelectorAll('[data-theme-choice]'));

  function currentTheme() {
    return html.dataset.theme === 'light' ? 'light' : 'dark';
  }

  function syncThemeUI(theme) {
    for (const btn of themeButtons) {
      const active = btn.dataset.themeChoice === theme;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function setTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    html.dataset.theme = next;
    html.style.colorScheme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (_) {}
    syncThemeUI(next);
  }

  syncThemeUI(currentTheme());

  for (const btn of themeButtons) {
    btn.addEventListener('click', () => {
      setTheme(btn.dataset.themeChoice);
    });
  }

  /* =========================================================================
     2. Responsive Mobile Navigation Drawer
     ========================================================================= */
  function isDrawerOpen() {
    return Boolean(sidebar && sidebar.classList.contains('open'));
  }

  function setDrawerOpen(open, restoreFocus) {
    if (!sidebar || !menuToggle || !drawerVeil) return;
    sidebar.classList.toggle('open', open);
    drawerVeil.classList.toggle('open', open);
    body.classList.toggle('drawer-open', open);
    menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    drawerVeil.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (!open && restoreFocus) {
      menuToggle.focus();
    }
  }

  if (menuToggle) {
    menuToggle.addEventListener('click', () => {
      setDrawerOpen(!isDrawerOpen(), false);
    });
  }

  if (drawerVeil) {
    drawerVeil.addEventListener('click', () => {
      setDrawerOpen(false, false);
    });
  }

  window.addEventListener('resize', () => {
    if (window.innerWidth > MOBILE_BREAKPOINT && isDrawerOpen()) {
      setDrawerOpen(false, false);
    }
  });

  /* =========================================================================
     3. Active Scroll Spy
     ========================================================================= */
  const navLinks = Array.from(document.querySelectorAll('[data-nav-link]'));
  const navById = new Map();
  for (const link of navLinks) {
    navById.set(link.dataset.navLink, link);
  }

  const spyTargets = Array.from(document.querySelectorAll('[data-section]')).filter((el) =>
    navById.has(el.dataset.section)
  );

  let activeSectionId = spyTargets[0] ? spyTargets[0].dataset.section : 'overview';

  function setActiveNav(id) {
    if (!id || !navById.has(id)) return;
    activeSectionId = id;
    for (const link of navLinks) {
      const isCurrent = link.dataset.navLink === id;
      link.classList.toggle('active', isCurrent);
      if (isCurrent) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  function updateScrollSpyFromPosition() {
    if (spyTargets.length === 0) return;

    const scrollBottom = window.scrollY + window.innerHeight;
    const docHeight = document.documentElement.scrollHeight;
    if (docHeight - scrollBottom <= 24) {
      setActiveNav(spyTargets[spyTargets.length - 1].dataset.section);
      return;
    }

    const offset = 112;
    let chosen = spyTargets[0].dataset.section;
    for (const el of spyTargets) {
      const rect = el.getBoundingClientRect();
      if (rect.top <= offset) {
        chosen = el.dataset.section;
      } else {
        break;
      }
    }
    if (chosen !== activeSectionId) {
      setActiveNav(chosen);
    }
  }

  let spyTicking = false;
  function scheduleSpyUpdate() {
    if (spyTicking) return;
    spyTicking = true;
    window.requestAnimationFrame(() => {
      spyTicking = false;
      updateScrollSpyFromPosition();
    });
  }

  window.addEventListener('scroll', scheduleSpyUpdate, { passive: true });
  window.addEventListener('hashchange', () => {
    const hashId = window.location.hash.replace(/^#/, '');
    if (navById.has(hashId)) {
      setActiveNav(hashId);
    } else {
      scheduleSpyUpdate();
    }
  });

  if ('IntersectionObserver' in window && spyTargets.length > 0) {
    const observer = new IntersectionObserver(
      () => {
        scheduleSpyUpdate();
      },
      { rootMargin: '-84px 0px -65% 0px', threshold: [0, 0.25] }
    );
    for (const el of spyTargets) {
      observer.observe(el);
    }
  }

  for (const link of navLinks) {
    link.addEventListener('click', () => {
      setActiveNav(link.dataset.navLink);
      if (window.innerWidth <= MOBILE_BREAKPOINT) {
        setDrawerOpen(false, false);
      }
    });
  }

  updateScrollSpyFromPosition();

  /* =========================================================================
     4. Instant Search Filter (/, Esc, live results + sidebar filter)
     ========================================================================= */
  const searchNodes = Array.from(document.querySelectorAll('[data-search-item]'));
  const searchIndex = searchNodes.map((el, idx) => {
    if (!el.id) {
      el.id = `doc-item-${idx + 1}`;
    }
    const title = (el.dataset.searchTitle || el.textContent || '').trim();
    const kind = (el.dataset.searchKind || 'Section').trim();
    const keywords = (el.dataset.searchKeywords || '').trim();

    let desc = '';
    if (el.tagName === 'TR') {
      const cells = Array.from(el.querySelectorAll('td'));
      desc = cells.length > 0 ? cells[cells.length - 1].textContent.trim() : '';
    } else {
      const firstPara = el.querySelector('p');
      desc = firstPara ? firstPara.textContent.trim() : '';
    }
    if (desc.length > 130) {
      desc = `${desc.slice(0, 127).trimEnd()}…`;
    }

    const haystack = `${title} ${kind} ${keywords} ${el.textContent || ''}`
      .toLowerCase()
      .replace(/\s+/g, ' ');

    return {
      id: el.id,
      el,
      title,
      titleLower: title.toLowerCase(),
      kind,
      keywordsLower: keywords.toLowerCase(),
      desc,
      haystack,
    };
  });

  const navGroups = Array.from(document.querySelectorAll('[data-nav-group]'));
  const defaultMetaHtml = '<span>Press <kbd>/</kbd> to search · <kbd>Shift+T</kbd> theme</span>';
  let flashTimer = null;
  let lastFlashed = null;

  function highlightTerms(text, tokens) {
    let safe = escapeHtml(text);
    if (!tokens.length) return safe;
    const pattern = new RegExp(`(${tokens.map(escapeRegex).join('|')})`, 'gi');
    safe = safe.replace(pattern, '<mark>$1</mark>');
    return safe;
  }

  function jumpToTarget(id) {
    const target = document.getElementById(id);
    if (!target) return;

    if (window.innerWidth <= MOBILE_BREAKPOINT && isDrawerOpen()) {
      setDrawerOpen(false, false);
    }

    target.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center',
    });

    if (history.replaceState) {
      history.replaceState(null, '', `#${id}`);
    }

    if (lastFlashed) {
      lastFlashed.classList.remove('search-hit-flash');
    }
    if (flashTimer) {
      clearTimeout(flashTimer);
    }
    target.classList.add('search-hit-flash');
    lastFlashed = target;
    flashTimer = setTimeout(() => {
      target.classList.remove('search-hit-flash');
    }, 1500);
  }

  function filterSidebarNav(tokens) {
    if (tokens.length === 0) {
      for (const link of navLinks) link.classList.remove('hidden');
      for (const group of navGroups) group.classList.remove('hidden');
      return;
    }

    for (const link of navLinks) {
      const secId = link.dataset.navLink;
      const secEl = document.getElementById(secId);
      const secText = `${link.textContent || ''} ${(secEl && secEl.textContent) || ''}`.toLowerCase();
      const matched = tokens.every((t) => secText.includes(t));
      link.classList.toggle('hidden', !matched);
    }

    for (const group of navGroups) {
      const anyVisible = Array.from(group.querySelectorAll('.nav-link')).some(
        (l) => !l.classList.contains('hidden')
      );
      group.classList.toggle('hidden', !anyVisible);
    }
  }

  function runSearch(rawQuery) {
    if (!searchResults || !searchMeta || !searchClear || !searchKbd) return;
    const trimmed = rawQuery.trim();
    const hasQuery = trimmed.length > 0;

    searchClear.classList.toggle('visible', hasQuery);
    searchKbd.style.display = hasQuery ? 'none' : '';

    if (!hasQuery) {
      searchResults.classList.remove('open');
      searchResults.innerHTML = '';
      searchMeta.innerHTML = defaultMetaHtml;
      filterSidebarNav([]);
      return;
    }

    const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
    filterSidebarNav(tokens);

    const scored = [];
    for (const item of searchIndex) {
      if (!tokens.every((t) => item.haystack.includes(t))) continue;
      let score = 0;
      const joined = tokens.join(' ');
      if (item.titleLower === joined) score += 120;
      else if (item.titleLower.startsWith(joined)) score += 80;
      else if (item.titleLower.includes(joined)) score += 55;
      for (const t of tokens) {
        if (item.titleLower.includes(t)) score += 20;
        if (item.keywordsLower.includes(t)) score += 12;
      }
      if (item.kind === 'Scope' || item.kind === 'Endpoint' || item.kind === 'Config') {
        score += 5;
      }
      scored.push({ item, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, 16);

    searchMeta.textContent = `${scored.length} match${scored.length === 1 ? '' : 'es'} — Enter to jump · Esc to clear`;
    searchResults.classList.add('open');

    if (top.length === 0) {
      searchResults.innerHTML = `<div class="search-empty">No matching sections, endpoints, scopes, or config keys for "${escapeHtml(trimmed)}".</div>`;
      return;
    }

    searchResults.innerHTML = top
      .map(
        ({ item }) => `
        <a class="search-hit" href="#${escapeHtml(item.id)}" data-jump-id="${escapeHtml(item.id)}">
          <span class="search-hit-top">
            <span class="search-hit-title">${highlightTerms(item.title, tokens)}</span>
            <span class="search-hit-kind">${escapeHtml(item.kind)}</span>
          </span>
          ${item.desc ? `<span class="search-hit-desc">${highlightTerms(item.desc, tokens)}</span>` : ''}
        </a>`
      )
      .join('');
  }

  function clearSearch(shouldBlur) {
    if (!searchInput) return;
    searchInput.value = '';
    runSearch('');
    if (shouldBlur) {
      searchInput.blur();
    }
  }

  function focusSearch() {
    if (!searchInput) return;
    if (window.innerWidth <= MOBILE_BREAKPOINT && !isDrawerOpen()) {
      setDrawerOpen(true, false);
    }
    searchInput.focus();
    searchInput.select();
  }

  if (searchInput) {
    searchInput.addEventListener('input', (ev) => {
      runSearch(ev.target.value);
    });

    searchInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (searchInput.value) {
          clearSearch(false);
        } else {
          searchInput.blur();
          if (isDrawerOpen()) setDrawerOpen(false, true);
        }
        return;
      }
      if (ev.key === 'Enter') {
        const firstHit = searchResults && searchResults.querySelector('.search-hit');
        if (firstHit) {
          ev.preventDefault();
          jumpToTarget(firstHit.dataset.jumpId);
        }
        return;
      }
      if (ev.key === 'ArrowDown') {
        const firstHit = searchResults && searchResults.querySelector('.search-hit');
        if (firstHit) {
          ev.preventDefault();
          firstHit.focus();
        }
      }
    });
  }

  if (searchClear) {
    searchClear.addEventListener('click', () => {
      clearSearch(false);
      if (searchInput) searchInput.focus();
    });
  }

  if (headerSearchTrigger) {
    headerSearchTrigger.addEventListener('click', focusSearch);
  }

  if (searchResults) {
    searchResults.addEventListener('click', (ev) => {
      const hit = ev.target && ev.target.closest ? ev.target.closest('.search-hit') : null;
      if (!hit) return;
      ev.preventDefault();
      jumpToTarget(hit.dataset.jumpId);
    });

    searchResults.addEventListener('keydown', (ev) => {
      const hit = ev.target && ev.target.closest ? ev.target.closest('.search-hit') : null;
      if (!hit) return;
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        const next = hit.nextElementSibling;
        if (next && next.classList.contains('search-hit')) next.focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        const prev = hit.previousElementSibling;
        if (prev && prev.classList.contains('search-hit')) {
          prev.focus();
        } else if (searchInput) {
          searchInput.focus();
        }
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        clearSearch(false);
        if (searchInput) searchInput.focus();
      }
    });
  }

  /* =========================================================================
     5. Global Keyboard Shortcuts (/ Search, Shift+T Theme, Esc Drawer)
     ========================================================================= */
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && isDrawerOpen() && document.activeElement !== searchInput) {
      ev.preventDefault();
      setDrawerOpen(false, true);
      return;
    }

    if (isTypingElement(document.activeElement) || ev.metaKey || ev.ctrlKey || ev.altKey) {
      return;
    }

    if (ev.key === '/') {
      ev.preventDefault();
      focusSearch();
    } else if (ev.shiftKey && ev.key === 'T') {
      ev.preventDefault();
      setTheme(currentTheme() === 'light' ? 'dark' : 'light');
    }
  });

  /* =========================================================================
     6. One-Click Copy Buttons (with Accessible Confirmation & Fallback)
     ========================================================================= */
  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }

    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  for (const btn of document.querySelectorAll('[data-copy]')) {
    let resetTimer = null;
    btn.addEventListener('click', async () => {
      const frame = btn.closest('.code-frame');
      const codeEl = frame && frame.querySelector('pre code');
      if (!codeEl) return;

      const ok = await copyText(codeEl.textContent || '');
      if (!ok) return;

      if (resetTimer) clearTimeout(resetTimer);
      btn.textContent = 'Copied';
      btn.classList.add('copied');
      btn.setAttribute('aria-label', 'Copied to clipboard');
      if (copyAnnouncer) {
        copyAnnouncer.textContent = '';
        window.setTimeout(() => {
          copyAnnouncer.textContent = 'Code snippet copied to clipboard.';
        }, 20);
      }

      resetTimer = window.setTimeout(() => {
        btn.textContent = 'Copy';
        btn.classList.remove('copied');
        btn.removeAttribute('aria-label');
      }, 2000);
    });
  }

  /* =========================================================================
     7. Accessible Tabbed Code Panels (cURL / Python / TypeScript)
     ========================================================================= */
  for (const tabRoot of document.querySelectorAll('[data-tabs]')) {
    const tabs = Array.from(tabRoot.querySelectorAll('[role="tab"]'));
    const panels = Array.from(tabRoot.querySelectorAll('[role="tabpanel"]'));

    function activateTab(tab) {
      const targetId = tab.dataset.tabTarget;
      for (const t of tabs) {
        const active = t === tab;
        t.setAttribute('aria-selected', active ? 'true' : 'false');
        t.tabIndex = active ? 0 : -1;
      }
      for (const p of panels) {
        p.classList.toggle('active', p.id === targetId);
      }
    }

    for (const tab of tabs) {
      tab.addEventListener('click', () => activateTab(tab));
      tab.addEventListener('keydown', (ev) => {
        const idx = tabs.indexOf(tab);
        let nextIdx = -1;
        if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx >= 0) {
          ev.preventDefault();
          activateTab(tabs[nextIdx]);
          tabs[nextIdx].focus();
        }
      });
    }
  }

  /* =========================================================================
     8. Reading Progress Bar
     ========================================================================= */
  const progressFill = document.getElementById('read-progress-fill');
  if (progressFill) {
    let progressTicking = false;
    function updateReadProgress() {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = Math.max(0, Math.min(100, (window.scrollY / maxScroll) * 100));
      progressFill.style.width = `${pct.toFixed(1)}%`;
    }
    window.addEventListener('scroll', () => {
      if (progressTicking) return;
      progressTicking = true;
      window.requestAnimationFrame(() => {
        progressTicking = false;
        updateReadProgress();
      });
    }, { passive: true });
    window.addEventListener('resize', updateReadProgress, { passive: true });
    updateReadProgress();
  }

  /* =========================================================================
     9. Interactive Screenshot & Diagram Lightbox
     ========================================================================= */
  const lightbox = document.getElementById('lightbox');
  const lbImg = document.getElementById('lightbox-img');
  const lbTitle = document.getElementById('lightbox-title');
  const lbCaption = document.getElementById('lightbox-caption');
  const lbCount = document.getElementById('lightbox-count');
  const lbPrev = document.getElementById('lightbox-prev');
  const lbNext = document.getElementById('lightbox-next');
  const lbClose = document.getElementById('lightbox-close');

  const lightboxTriggers = Array.from(document.querySelectorAll('[data-lightbox]'));
  const lightboxItems = [];
  const seenSrcKey = new Map();

  for (const trigger of lightboxTriggers) {
    const key = trigger.dataset.lbGroup || trigger.dataset.lbDark || trigger.dataset.lbLight || trigger.dataset.lbTitle || '';
    if (!seenSrcKey.has(key)) {
      seenSrcKey.set(key, lightboxItems.length);
      lightboxItems.push({
        key,
        title: trigger.dataset.lbTitle || 'Preview',
        caption: trigger.dataset.lbCaption || '',
        dark: trigger.dataset.lbDark || '',
        light: trigger.dataset.lbLight || trigger.dataset.lbDark || '',
      });
    }
    trigger.dataset.lbIndex = String(seenSrcKey.get(key));
  }

  let lbIndex = 0;
  let lbOpener = null;

  function renderLightboxItem() {
    if (!lightbox || !lbImg || lightboxItems.length === 0) return;
    const item = lightboxItems[lbIndex];
    const src = currentTheme() === 'light' && item.light ? item.light : item.dark;
    lbImg.src = src;
    lbImg.alt = item.title;
    if (lbTitle) lbTitle.textContent = item.title;
    if (lbCaption) lbCaption.textContent = item.caption;
    if (lbCount) lbCount.textContent = `${lbIndex + 1} / ${lightboxItems.length}`;
  }

  function openLightbox(index, opener) {
    if (!lightbox || lightboxItems.length === 0) return;
    lbIndex = ((index % lightboxItems.length) + lightboxItems.length) % lightboxItems.length;
    lbOpener = opener || document.activeElement;
    renderLightboxItem();
    lightbox.classList.add('open');
    lightbox.setAttribute('aria-hidden', 'false');
    body.classList.add('lightbox-open');
    if (lbClose) lbClose.focus();
  }

  function closeLightbox() {
    if (!lightbox || !lightbox.classList.contains('open')) return;
    lightbox.classList.remove('open');
    lightbox.setAttribute('aria-hidden', 'true');
    body.classList.remove('lightbox-open');
    if (lbOpener && typeof lbOpener.focus === 'function') {
      lbOpener.focus();
    }
    lbOpener = null;
  }

  function stepLightbox(delta) {
    if (!lightbox || !lightbox.classList.contains('open') || lightboxItems.length === 0) return;
    lbIndex = (lbIndex + delta + lightboxItems.length) % lightboxItems.length;
    renderLightboxItem();
  }

  for (const trigger of lightboxTriggers) {
    trigger.addEventListener('click', () => {
      openLightbox(Number(trigger.dataset.lbIndex || 0), trigger);
    });
  }

  if (lbPrev) lbPrev.addEventListener('click', () => stepLightbox(-1));
  if (lbNext) lbNext.addEventListener('click', () => stepLightbox(1));
  if (lbClose) lbClose.addEventListener('click', closeLightbox);

  if (lightbox) {
    lightbox.addEventListener('click', (ev) => {
      if (ev.target === lightbox) closeLightbox();
    });
  }

  document.addEventListener('keydown', (ev) => {
    if (!lightbox || !lightbox.classList.contains('open')) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeLightbox();
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      stepLightbox(-1);
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      stepLightbox(1);
    }
  });

  // Keep open lightbox image aligned if theme flips with Shift+T
  const origObserver = new MutationObserver(() => {
    if (lightbox && lightbox.classList.contains('open')) {
      renderLightboxItem();
    }
  });
  origObserver.observe(html, { attributes: true, attributeFilter: ['data-theme'] });
})();
