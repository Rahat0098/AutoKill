/* GlideSelect — vanilla port of the ReactBits component.
   Select chip whose menu pops from its corner and whose highlight glides
   between rows. Upgrades native <select> elements in place: the original
   select stays in the DOM (hidden) as the source of truth, so every
   existing `$('#id').value` and change listener keeps working. */
(function () {
  const SIZES = { sm: { chip: 32, row: 28, font: 12 }, md: { chip: 38, row: 34, font: 13 }, lg: { chip: 44, row: 40, font: 14 } };
  const GAP = 1, MENU_GAP = 6;
  const ARROW = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  const CHECK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  let uidn = 0;

  class GlideSelect {
    constructor(selectEl, opts = {}) {
      this.sel = selectEl;
      this.o = Object.assign({ size: 'md', radius: 12, menuWidth: 176, placement: 'bottom', align: 'left',
        popDuration: 180, glideDuration: 220, rememberPosition: true, showTags: true }, opts);
      this.items = [...selectEl.options].map(o => ({ value: o.value, label: o.textContent || o.value }));
      this.current = selectEl.value;
      this.phase = 'closed'; this.active = null; this.side = this.o.placement;
      this.instant = false; this.closeTimer = null; this.scrub = null;
      this.id = 'gs' + (++uidn);
      this.S = SIZES[this.o.size] || SIZES.md;
      this.step = this.S.row + GAP;
      this.popOut = Math.round((this.o.popDuration * 2) / 3);
      this.root = document.createElement('div');
      this.root.className = 'glide-select';
      this.root.dataset.size = this.o.size;
      const vars = {
        '--gs-accent': opts.accentColor || '#ffffff',
        '--gs-surface': opts.surfaceColor || '#0a0a0a',
        '--gs-highlight': opts.highlightColor || 'rgba(255,255,255,.14)',
        '--gs-text': opts.textColor || '#ffffff',
        '--gs-radius': this.o.radius + 'px',
        '--gs-inner-radius': Math.max(3, this.o.radius - 4) + 'px',
        '--gs-chip': this.S.chip + 'px',
        '--gs-row': this.S.row + 'px',
        '--gs-font': this.S.font + 'px',
        '--gs-menu-w': this.o.menuWidth + 'px',
        '--gs-pop': this.o.popDuration + 'ms',
        '--gs-pop-out': this.popOut + 'ms',
        '--gs-glide': this.o.glideDuration + 'ms',
        '--gs-origin': `${this.side === 'bottom' ? 'top' : 'bottom'} ${this.o.align}`,
      };
      for (const k in vars) this.root.style.setProperty(k, vars[k]);
      this.trigger = document.createElement('button');
      this.trigger.type = 'button';
      this.trigger.className = 'glide-select__trigger';
      this.trigger.setAttribute('role', 'combobox');
      this.trigger.setAttribute('aria-haspopup', 'listbox');
      this.trigger.setAttribute('aria-expanded', 'false');
      this.trigger.setAttribute('aria-controls', this.id + '-list');
      this.trigger.setAttribute('aria-label', selectEl.getAttribute('aria-label') || selectEl.id || 'Select');
      this.trigger.disabled = selectEl.disabled;
      this.label = document.createElement('span');
      this.label.className = 'glide-select__label';
      this.chevron = document.createElement('span');
      this.chevron.className = 'glide-select__chevron';
      this.chevron.setAttribute('aria-hidden', 'true');
      this.chevron.innerHTML = ARROW;
      this.trigger.append(this.label, this.chevron);
      this.menu = document.createElement('div');
      this.menu.className = 'glide-select__menu';
      this.menu.dataset.state = 'open';
      this.menu.dataset.side = this.side;
      this.menu.dataset.align = this.o.align;
      this.list = document.createElement('div');
      this.list.id = this.id + '-list';
      this.list.className = 'glide-select__list';
      this.list.setAttribute('role', 'listbox');
      this.pill = document.createElement('span');
      this.pill.className = 'glide-select__pill';
      this.pill.setAttribute('aria-hidden', 'true');
      this.list.appendChild(this.pill);
      this.rows = this.items.map((it, i) => {
        const row = document.createElement('div');
        row.className = 'glide-select__option';
        row.id = `${this.id}-${i}`;
        row.setAttribute('role', 'option');
        row.dataset.index = i;
        const name = document.createElement('span');
        name.className = 'glide-select__name';
        name.textContent = it.label;
        const check = document.createElement('span');
        check.className = 'glide-select__check';
        check.setAttribute('aria-hidden', 'true');
        check.innerHTML = CHECK;
        row.append(name, check);
        this.list.appendChild(row);
        return row;
      });
      this.menu.appendChild(this.list);
      this.root.append(this.trigger, this.menu);
      this.menu.style.display = 'none';
      selectEl.after(this.root);
      selectEl.style.display = 'none';
      this.syncLabel();
      this.bind();
    }
    get selected() { return this.items.findIndex(it => it.value === this.current); }
    syncLabel() {
      const i = this.selected;
      this.label.textContent = i >= 0 ? this.items[i].label : 'Select…';
      if (i < 0) this.label.dataset.empty = ''; else delete this.label.dataset.empty;
      this.trigger.setAttribute('aria-activedescendant', this.active !== null ? `${this.id}-${this.active}` : '');
      this.rows.forEach((r, k) => {
        r.setAttribute('aria-selected', k === i ? 'true' : 'false');
        const c = r.querySelector('.glide-select__check');
        if (k === i) c.dataset.on = ''; else delete c.dataset.on;
      });
    }
    positionMenu() {
      const r = this.root.getBoundingClientRect();
      // smallest reliable viewport height (innerHeight can be stale on mobile while the URL bar animates)
      const vh = Math.min(window.innerHeight || 1e9, (window.visualViewport && window.visualViewport.height) || 1e9, document.documentElement.clientHeight || 1e9);
      const vw = Math.min(window.innerWidth || 1e9, (window.visualViewport && window.visualViewport.width) || 1e9, document.documentElement.clientWidth || 1e9);
      // horizontal: never leave the viewport
      const mw = this.menu.offsetWidth || this.o.menuWidth;
      let align = this.o.align;
      const spaceRight = vw - r.left - 8;
      const spaceLeft = r.right - 8;
      if (align === 'left' && mw > spaceRight && spaceLeft > spaceRight) align = 'right';
      else if (align === 'right' && mw > spaceLeft && spaceRight > spaceLeft) align = 'left';
      this.menu.dataset.align = align;
      // vertical: flip when the preferred side has no room; scroll when neither fits
      const need = this.menu.offsetHeight + MENU_GAP;
      const below = vh - r.bottom - 8;
      const above = r.top - 8;
      let side = this.o.placement;
      if (side === 'bottom' && below < need && above > below) side = 'top';
      else if (side === 'top' && above < need && below > above) side = 'bottom';
      this.side = side;
      this.menu.dataset.side = side;
      const avail = Math.max(120, side === 'bottom' ? below : above);
      this.list.style.maxHeight = (avail - MENU_GAP - 10) + 'px';
      this.list.style.overflowY = 'auto';
      this.root.style.setProperty('--gs-origin', `${side === 'bottom' ? 'top' : 'bottom'} ${align}`);
      // corrective pass: after the max-height applies, verify the menu really fits
      let mr = this.menu.getBoundingClientRect();
      if (side === 'bottom' && mr.bottom > vh - 6 && above > below) {
        this.side = side = 'top';
        this.menu.dataset.side = side;
        this.root.style.setProperty('--gs-origin', `bottom ${align}`);
        mr = this.menu.getBoundingClientRect();
      }
      if (mr.top < 6 && mr.height > 60) {
        const cur = parseFloat(this.list.style.maxHeight) || this.list.offsetHeight;
        this.list.style.maxHeight = Math.max(80, cur - (6 - mr.top) - 12) + 'px';
      }
      this.menu.style.transitionDuration = this.instant ? '0ms' : '';
      this.menu.dataset.state = 'closed';
      void this.menu.offsetHeight;
      this.menu.dataset.state = 'open';
      this.pill.style.transition = 'none';
      this.placePill(this.selected);
      this.pill.style.opacity = '0';
      void this.pill.offsetHeight;
      this.pill.style.transition = '';
    }
    placePill(i) {
      const row = this.rows[i];
      if (!row) return;
      this.pill.style.height = row.offsetHeight + 'px';
      this.pill.style.transform = `translateY(${row.offsetTop}px)`;
    }
    movePill() {
      if (this.phase !== 'open') return;
      if (this.active === null) { this.pill.style.opacity = '0'; return; }
      const jump = this.instant || this.pill.style.opacity !== '1';
      this.pill.style.transitionDuration = jump ? '0ms, 0ms, 150ms' : '';
      this.placePill(this.active);
      this.pill.style.opacity = '1';
      this.instant = false;
    }
    open(viaKey) {
      if (this.trigger.disabled || !this.items.length) return;
      clearTimeout(this.closeTimer);
      this.instant = !!viaKey;
      this.active = this.selected >= 0 ? this.selected : (viaKey ? 0 : null);
      this.phase = 'open';
      this.menu.style.display = '';
      this.list.dataset.live = this.active !== null ? '' : undefined;
      if (this.active === null) delete this.list.dataset.live;
      this.trigger.setAttribute('aria-expanded', 'true');
      this.positionMenu();
      this.movePill();
    }
    close(mode) {
      this.active = null;
      clearTimeout(this.closeTimer);
      delete this.list.dataset.live;
      this.trigger.setAttribute('aria-expanded', 'false');
      if (mode === 'instant' || this.phase === 'closed') { this.phase = 'closed'; this.menu.style.display = 'none'; return; }
      this.menu.style.transitionDuration = '';
      this.menu.dataset.state = 'closed';
      this.phase = 'closing';
      this.closeTimer = setTimeout(() => { this.phase = 'closed'; this.menu.style.display = 'none'; }, this.popOut + 20);
    }
    pick(i, viaKey) {
      const it = this.items[i];
      if (!it) { this.close('instant'); return; }
      if (it.value !== this.current) {
        this.current = it.value;
        this.sel.value = it.value;
        this.sel.dispatchEvent(new Event('change', { bubbles: true }));
        if (!viaKey) { this.root.dataset.swap = ''; }
        this.syncLabel();
      }
      this.close(viaKey ? 'instant' : 'pop');
      this.trigger.focus({ preventScroll: true });
    }
    setActive(i) {
      if (i === this.active) return;
      this.active = i;
      this.list.dataset.live = i !== null ? '' : undefined;
      if (i === null) delete this.list.dataset.live;
      this.trigger.setAttribute('aria-activedescendant', i !== null ? `${this.id}-${i}` : '');
      this.movePill();
    }
    bind() {
      const tr = this.trigger;
      tr.addEventListener('pointerdown', e => {
        if (e.button !== 0 || tr.disabled) return;
        tr.focus({ preventScroll: true });
        if (this.phase === 'open') this.close('pop'); else this.open(false);
      });
      tr.addEventListener('click', e => {
        if (e.detail !== 0) return;
        if (this.phase === 'open') this.close('instant'); else this.open(true);
      });
      tr.addEventListener('keydown', e => {
        const k = e.key, n = this.items.length;
        const cur = this.active !== null ? this.active : Math.max(0, this.selected);
        if (this.phase !== 'open') {
          if (k === 'Enter' || k === ' ' || k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); this.open(true); }
          return;
        }
        const go = i => { e.preventDefault(); this.instant = true; this.setActive(Math.min(n - 1, Math.max(0, i))); };
        if (k === 'ArrowDown' || k === 'ArrowUp') go(this.active === null ? cur : cur + (k === 'ArrowDown' ? 1 : -1));
        else if (k === 'Home' || k === 'End') go(k === 'Home' ? 0 : n - 1);
        else if (k === 'Enter' || k === ' ') { e.preventDefault(); this.pick(cur, true); }
        else if (k === 'Escape' || k === 'Tab') { if (k === 'Escape') e.preventDefault(); this.close('instant'); }
        else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const c = k.toLowerCase();
          for (let s = 1; s <= n; s++) { const i = (cur + s) % n; if (String(this.items[i].label).toLowerCase().startsWith(c)) { go(i); break; } }
        }
      });
      this.onOutside = e => { if (!this.root.contains(e.target)) this.close('pop'); };
      document.addEventListener('pointerdown', this.onOutside, true);
      this.root.addEventListener('animationend', e => { if (e.animationName === 'gs-swap') delete this.root.dataset.swap; });
      const rowAt = y => {
        if (!this.scrub) return null;
        const yy = y - this.scrub.top;
        for (let i = 0; i < this.rows.length; i++) {
          const r = this.rows[i];
          if (yy >= r.offsetTop && yy < r.offsetTop + r.offsetHeight) return i;
        }
        return null;
      };
      this.list.addEventListener('pointerdown', e => {
        if (this.scrub || e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        try { this.list.setPointerCapture(e.pointerId); } catch {}
        this.scrub = { id: e.pointerId, top: this.list.getBoundingClientRect().top };
        this.instant = true;
        this.setActive(rowAt(e.clientY));
      });
      this.list.addEventListener('pointermove', e => {
        if (!this.scrub || this.scrub.id !== e.pointerId) return;
        this.setActive(rowAt(e.clientY));
      });
      const up = e => {
        if (!this.scrub || this.scrub.id !== e.pointerId) return;
        const rowEl = e.target.closest && e.target.closest('[data-index]');
        const i = e.type === 'pointerup' ? (rowAt(e.clientY) ?? (rowEl ? Number(rowEl.dataset.index) : null)) : null;
        this.scrub = null;
        if (i !== null) this.pick(i, false);
        else if (!this.o.rememberPosition) this.setActive(null);
      };
      this.list.addEventListener('pointerup', up);
      this.list.addEventListener('pointercancel', up);
      this.list.addEventListener('lostpointercapture', up);
      this.list.addEventListener('pointerover', e => {
        if (e.pointerType === 'touch' || this.scrub) return;
        const row = e.target.closest('[data-index]');
        if (row) this.setActive(Number(row.dataset.index));
      });
      this.list.addEventListener('pointerleave', () => { if (!this.scrub && !this.o.rememberPosition) this.setActive(null); });
      this.rows.forEach((row, i) => row.addEventListener('click', e => { if (e.detail === 0) this.pick(i, true); }));
      // keep the chip in sync if app code changes the select value directly
      this.sel.addEventListener('change', () => { this.current = this.sel.value; this.syncLabel(); });
    }
  }

  function upgradeSelect(sel) {
    if (!sel || sel.dataset.glideDone || sel.multiple || (sel.size && sel.size > 1)) return;
    sel.dataset.glideDone = '1';
    const size = sel.dataset.gsize || 'md';
    const menuWidth = parseInt(sel.dataset.gwidth, 10) || 176;
    const radius = parseInt(sel.dataset.gradius, 10) || 12;
    new GlideSelect(sel, { size, menuWidth, radius });
  }
  function upgradeAll(root) {
    (root || document).querySelectorAll('select:not([data-glide-done])').forEach(upgradeSelect);
  }
  window.upgradeGlideSelects = upgradeAll;
  document.addEventListener('DOMContentLoaded', () => {
    upgradeAll(document);
    // any select rendered later (views re-render constantly) gets upgraded too
    let queued = false;
    new MutationObserver(muts => {
      if (queued) return;
      for (const mu of muts) for (const n of mu.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'SELECT' || n.querySelector && n.querySelector('select')) {
          if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; upgradeAll(document); }); }
          return;
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
})();
