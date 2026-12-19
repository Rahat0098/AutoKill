/* TimeWheel — vanilla port of the ReactBits TimeWheel component.
   No React, no framer-motion: inertial drag wheels, snap-to-row selection,
   mouse-wheel and keyboard support, same visual math (rotateX perspective). */
(function () {
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
  const wrap = (n, count) => ((n % count) + count) % count;
  const pad = n => String(n).padStart(2, '0');
  const reduced = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  class Wheel {
    constructor(parent, opts) {
      this.o = Object.assign({ label: '', index: 0, count: 12, text: i => String(i), change: () => {}, rows: 5, height: 40, inertia: 0.15, settle: 0.32, disabled: false, bounded: false }, opts);
      this.pos = this.o.index;
      this.center = Math.round(this.pos);
      this.raf = 0; this.drag = null; this.wheelDelta = 0; this.wheelAt = 0;
      this.root = document.createElement('div');
      this.root.className = 'tw-column';
      this.root.setAttribute('role', 'spinbutton');
      this.root.setAttribute('aria-label', this.o.label);
      this.root.tabIndex = this.o.disabled ? -1 : 0;
      parent.appendChild(this.root);
      this.ticks = [];
      for (let i = 0; i < this.o.rows + 4; i++) {
        const d = document.createElement('span');
        d.className = 'tw-digit';
        d.setAttribute('aria-hidden', 'true');
        d.style.height = this.o.height + 'px';
        d.style.marginTop = (-this.o.height / 2) + 'px';
        this.root.appendChild(d);
        this.ticks.push(d);
      }
      this.renderSlots(); this.draw();
      this.bind();
    }
    valid(n) { return this.o.bounded ? clamp(n, 0, this.o.count - 1) : wrap(n, this.o.count); }
    target(n) { return this.o.bounded ? n : this.pos + wrap(n - this.pos + this.o.count / 2, this.o.count) - this.o.count / 2; }
    choose(n) {
      const next = this.valid(Math.round(n));
      if (next !== this.o.index) { this.o.index = next; this.o.change(next); }
      this.snap(this.target(this.o.index));
    }
    snap(n) {
      cancelAnimationFrame(this.raf);
      if (reduced() || this.o.settle <= 0) { this.pos = n; this.draw(); return; }
      const from = this.pos, t0 = performance.now(), dur = this.o.settle * 1000;
      const step = now => {
        const k = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - k, 3);
        this.pos = from + (n - from) * e;
        this.draw();
        if (k < 1) this.raf = requestAnimationFrame(step);
      };
      this.raf = requestAnimationFrame(step);
    }
    renderSlots() {
      this.center = Math.round(this.pos);
      const half = Math.floor(this.o.rows / 2);
      this.ticks.forEach((el, i) => {
        const slot = this.center + i - half - 2;
        el._slot = slot;
        if (this.o.bounded && (slot < 0 || slot >= this.o.count)) { el.style.display = 'none'; return; }
        el.style.display = '';
        el.textContent = this.o.text(this.valid(slot));
      });
    }
    draw() {
      if (Math.round(this.pos) !== this.center) this.renderSlots();
      const rows = this.o.rows, h = this.o.height;
      for (const el of this.ticks) {
        if (el.style.display === 'none') continue;
        const d = el._slot - this.pos;
        const angle = clamp(d / (rows * 0.49), -1.6, 1.6);
        el.style.transform = `translateY(${Math.sin(angle) * h * rows * 0.49}px) scale(${(0.81 + 0.19 * Math.cos(angle)).toFixed(3)}) rotateX(${(-angle * 47).toFixed(1)}deg)`;
        el.style.opacity = Math.pow(Math.max(0, 1 - Math.abs(d) / (rows / 2 + 0.4)), 1.6).toFixed(3);
      }
    }
    bind() {
      const el = this.root;
      el.addEventListener('keydown', e => {
        if (this.o.disabled) return;
        const steps = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 };
        let to = null;
        if (e.key === 'Home') to = 0;
        else if (e.key === 'End') to = this.o.count - 1;
        else if (steps[e.key] != null) to = this.o.index + steps[e.key];
        if (to === null) return;
        e.preventDefault(); this.drag = null; this.choose(to);
      });
      el.addEventListener('wheel', e => {
        if (e.ctrlKey || !e.deltaY || this.drag) return;
        e.preventDefault();
        if (e.timeStamp - this.wheelAt > 130) this.wheelDelta = 0;
        this.wheelAt = e.timeStamp;
        this.wheelDelta += e.deltaY * (e.deltaMode === 0 ? 1 : this.o.height);
        if (Math.abs(this.wheelDelta) >= this.o.height * 0.65) {
          this.choose(this.o.index + Math.sign(this.wheelDelta));
          this.wheelDelta = 0;
        }
      }, { passive: false });
      el.addEventListener('pointerdown', e => {
        if (this.o.disabled || !e.isPrimary || e.button !== 0) return;
        try { el.setPointerCapture(e.pointerId); } catch {}
        cancelAnimationFrame(this.raf);
        this.drag = { id: e.pointerId, start: e.clientY, last: e.clientY, from: this.pos, at: e.timeStamp, velocity: 0 };
      });
      el.addEventListener('pointermove', e => {
        const d = this.drag;
        if (!d || this.o.disabled || d.id !== e.pointerId) return;
        const pitch = el.getBoundingClientRect().height / this.o.rows;
        const next = d.from + (d.start - e.clientY) / pitch;
        const interval = Math.max(8, e.timeStamp - d.at);
        const speed = (((d.last - e.clientY) / pitch) * 1000) / interval;
        d.velocity = interval > 90 ? 0 : d.velocity * 0.45 + speed * 0.55;
        d.at = e.timeStamp; d.last = e.clientY;
        this.pos = this.o.bounded ? clamp(next, -0.18, this.o.count - 0.82) : next;
        this.draw();
      });
      const end = (e, cancel = false) => {
        const d = this.drag;
        if (!d || e.pointerId !== d.id) return;
        this.drag = null;
        if (cancel || this.o.disabled) { this.snap(this.target(this.o.index)); return; }
        if (Math.abs(d.start - e.clientY) < 4) {
          const rect = el.getBoundingClientRect();
          const offset = ((e.clientY - rect.top - rect.height / 2) / rect.height) * this.o.rows;
          this.choose(d.from + offset);
        } else {
          const carry = reduced() || e.timeStamp - d.at > 85 ? 0
            : clamp(d.velocity * this.o.inertia, -Math.min(this.o.count / 2 - 0.1, 7), Math.min(this.o.count / 2 - 0.1, 7));
          this.choose(this.pos + carry);
        }
      };
      el.addEventListener('pointerup', e => end(e));
      el.addEventListener('lostpointercapture', e => end(e, true));
    }
  }

  class TimeWheel {
    constructor(el, opts = {}) {
      const o = this.o = Object.assign({ defaultValue: '09:41', format: '12h', minuteStep: 1, rowHeight: 40, visibleRows: 5, fontSize: 22, inertia: 0.15, settle: 0.32, surfaceColor: '#171719', selectionColor: '#2b2b2e', inkColor: '#fafafa', disabled: false, ariaLabel: 'Time', className: '', onChange: null }, opts);
      el.classList.add('time-wheel');
      if (o.className) el.classList.add(o.className);
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', o.ariaLabel);
      el.style.height = (o.rowHeight * o.visibleRows + 12) + 'px';
      el.style.width = (o.format === '12h' ? 252 : 188) + 'px';
      el.style.background = o.surfaceColor;
      el.style.color = o.inkColor;
      el.style.fontSize = o.fontSize + 'px';
      el.style.opacity = o.disabled ? 0.5 : 1;
      const sel = document.createElement('div');
      sel.className = 'tw-selection';
      sel.style.height = o.rowHeight + 'px';
      sel.style.background = o.selectionColor;
      el.appendChild(sel);
      const [h0, m0] = String(o.defaultValue || '09:41').split(':').map(Number);
      this.hour = clamp(Math.trunc(h0) || 0, 0, 23);
      this.step = clamp(Math.round(o.minuteStep), 1, 59);
      this.minute = clamp(Math.round((m0 || 0) / this.step), 0, Math.floor(59 / this.step)) * this.step;
      this.twelve = o.format === '12h';
      const common = { rows: o.visibleRows, height: o.rowHeight, inertia: o.inertia, settle: o.settle, disabled: o.disabled };
      this.hourWheel = new Wheel(el, { ...common, label: 'Hour', count: this.twelve ? 12 : 24, index: this.twelve ? this.hour % 12 : this.hour,
        text: i => pad(this.twelve && i === 0 ? 12 : i), change: i => this.change(i + (this.twelve && this.hour >= 12 ? 12 : 0), this.minute) });
      const colon = document.createElement('span');
      colon.className = 'tw-colon'; colon.setAttribute('aria-hidden', 'true'); colon.textContent = ':';
      el.appendChild(colon);
      this.minuteWheel = new Wheel(el, { ...common, label: 'Minute', count: Math.ceil(60 / this.step), index: this.minute / this.step,
        text: i => pad(i * this.step), change: i => this.change(this.hour, i * this.step) });
      if (this.twelve) {
        this.periodWheel = new Wheel(el, { ...common, label: 'Period', count: 2, index: this.hour >= 12 ? 1 : 0,
          text: i => (i ? 'PM' : 'AM'), change: i => this.change((this.hour % 12) + i * 12, this.minute), bounded: true });
      }
    }
    change(h, m) {
      h = clamp(h, 0, 23); m = clamp(m, 0, 59);
      if (h === this.hour && m === this.minute) return;
      this.hour = h; this.minute = m;
      if (this.o.onChange) this.o.onChange(pad(h) + ':' + pad(m));
    }
    get value() { return pad(this.hour) + ':' + pad(this.minute); }
  }

  window.TimeWheel = TimeWheel;
})();
