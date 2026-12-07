(() => {
  'use strict';

  const STORE_KEY = 'sales-summary-v1';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const uid = () => (window.crypto && crypto.randomUUID
    ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));

  const STATUS = {
    new:      { label: 'Не обзвонен', tone: 'gray',   icon: 'i-phone' },
    agreed:   { label: 'Согласие',    tone: 'green',  icon: 'i-check' },
    sold:     { label: 'Продано',     tone: 'teal',   icon: 'i-cart' },
    refused:  { label: 'Отказ',       tone: 'red',    icon: 'i-x' },
    noanswer: { label: 'Не ответил',  tone: 'orange', icon: 'i-phone-off' },
    callback: { label: 'Перезвонить', tone: 'purple', icon: 'i-clock' }
  };

  const TONE_COLOR = {
    green: '#30d158',
    teal: '#30b0c7',
    red: '#ff453a',
    orange: '#ff9f0a',
    purple: '#bf5af2',
    gray: '#8e8e93'
  };

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ESC[ch]);

  let state;
  let toastTimer = null;
  let confirmHandler = null;
  let installPrompt = null;

  const ui = {
    view: 'dashboard',
    search: '',
    clientFilter: 'all',
    journalFilter: 'all',
    editingClient: null,
    callClientId: null,
    callResult: null
  };

  /* ======================= Данные ======================= */

  function seedState() {
    const now = new Date().toISOString();
    const clients = Array.from({ length: 21 }, (_, i) => {
      const num = String(i + 1).padStart(2, '0');
      return {
        id: uid(),
        name: `Клиент ${num}`,
        site: `Сайт ${num}`,
        phone: '',
        status: 'new',
        comment: '',
        createdAt: now,
        updatedAt: now
      };
    });
    return {
      clients,
      calls: [],
      settings: { theme: 'system' },
      updatedAt: Date.now(),
      pristine: true
    };
  }

  function normalizeState(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    s.calls = Array.isArray(s.calls) ? s.calls : [];
    s.settings = s.settings && typeof s.settings === 'object' ? s.settings : { theme: 'system' };
    if (!['system', 'light', 'dark'].includes(s.settings.theme)) s.settings.theme = 'system';
    s.updatedAt = Number(s.updatedAt) || Date.now();
    s.pristine = s.pristine === true;
    s.clients = (Array.isArray(s.clients) ? s.clients : []).map((c) => {
      const created = c.createdAt || new Date().toISOString();
      return {
        id: c.id || uid(),
        name: String(c.name || 'Без имени'),
        site: String(c.site || ''),
        phone: String(c.phone || ''),
        status: STATUS[c.status] ? c.status : 'new',
        comment: String(c.comment || ''),
        createdAt: created,
        updatedAt: c.updatedAt || created
      };
    });
    s.calls = s.calls
      .filter((c) => c && STATUS[c.result])
      .map((c) => ({
        id: c.id || uid(),
        date: c.date || todayISO(),
        clientId: c.clientId || null,
        clientName: String(c.clientName || 'Клиент'),
        result: c.result,
        comment: String(c.comment || ''),
        createdAt: c.createdAt || new Date().toISOString()
      }));
    return s;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalizeState(JSON.parse(raw));
    } catch (err) {
      console.warn('Не удалось прочитать сохранённые данные', err);
    }
    return seedState();
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('Не удалось сохранить данные', err);
      toast('Не удалось сохранить данные на устройстве');
    }
  }

  function save() {
    state.updatedAt = Date.now();
    state.pristine = false;
    saveLocal();
    schedulePush();
  }

  /* ======================= Утилиты ======================= */

  function plural(n, one, few, many) {
    const m10 = n % 10;
    const m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
    return many;
  }

  function todayISO() {
    const d = new Date();
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function parseDate(value) {
    if (!value) return null;
    const d = new Date(value.length === 10 ? value + 'T00:00:00' : value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function fmtDate(value) {
    const d = parseDate(value);
    if (!d) return '—';
    const opts = { day: 'numeric', month: 'short' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('ru-RU', opts).replace('.', '');
  }

  function fmtDateTime(value) {
    const d = parseDate(value);
    if (!d) return '—';
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return `сегодня, ${time}`;
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  }

  function getInitials(name) {
    const parts = String(name || '').trim().split(/\s+/)
      .filter((p) => /[^\d]/.test(p));
    if (!parts.length) return '—';
    return parts.slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  }

  function toneOf(status) {
    return (STATUS[status] || STATUS.new).tone;
  }

  function stats() {
    const counts = { new: 0, agreed: 0, sold: 0, refused: 0, noanswer: 0, callback: 0 };
    state.clients.forEach((c) => { counts[c.status] = (counts[c.status] || 0) + 1; });
    const total = state.clients.length;
    const called = total - counts.new;
    const success = counts.agreed + counts.sold;
    const conversion = called ? Math.round((success / called) * 100) : 0;
    return { ...counts, total, called, success, conversion };
  }

  /* ======================= Тема ======================= */

  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  function resolveTheme() {
    const mode = state.settings.theme;
    if (mode === 'system') return darkQuery.matches ? 'dark' : 'light';
    return mode;
  }

  function applyTheme() {
    const resolved = resolveTheme();
    document.documentElement.dataset.theme = resolved;

    const meta = $('#themeColor');
    if (meta) meta.content = resolved === 'dark' ? '#0d0f14' : '#eef1f7';

    const use = $('#themeIcon use');
    if (use) use.setAttribute('href', resolved === 'dark' ? '#i-sun' : '#i-moon');

    $$('#themeSegmented button').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.themeChoice === state.settings.theme);
    });
  }

  /* ======================= Отрисовка ======================= */

  function renderAll() {
    renderSidebar();
    renderStats();
    renderDonut();
    renderProgress();
    renderRecent();
    renderClients();
    renderJournal();
    renderSync();
  }

  function renderSidebar() {
    const s = stats();
    $('#navClientsCount').textContent = String(s.total);
    $('#navCallsCount').textContent = String(state.calls.length);
    $('#miniCalled').textContent = String(s.called);
    $('#miniTotal').textContent = String(s.total);
    const pct = s.total ? Math.round((s.called / s.total) * 100) : 0;
    $('#miniBar').style.width = pct + '%';

    const sub = `${s.total} ${plural(s.total, 'сайт', 'сайта', 'сайтов')} · ${s.called} ${plural(s.called, 'обзвонен', 'обзвонено', 'обзвонено')}`;
    $('#tbSub').textContent = sub;

    const clientsSub = $('#view-clients .sub');
    if (clientsSub) {
      clientsSub.textContent = `${s.total} ${plural(s.total, 'готовый сайт', 'готовых сайта', 'готовых сайтов')} · обзвонено ${s.called} из ${s.total}`;
    }
  }

  function renderStats() {
    const s = stats();
    const cards = [
      { label: 'Всего сайтов', value: s.total, icon: 'i-grid', tone: 'blue' },
      { label: 'Обзвонено', value: s.called, icon: 'i-phone', tone: 'blue' },
      { label: 'Согласились', value: s.agreed, icon: 'i-check', tone: 'green' },
      { label: 'Отказались', value: s.refused, icon: 'i-x', tone: 'red' },
      { label: 'Не ответили', value: s.noanswer, icon: 'i-phone-off', tone: 'orange' },
      { label: 'Продано', value: s.sold, icon: 'i-cart', tone: 'teal' }
    ];

    $('#statsGrid').innerHTML = cards.map((c) => `
      <div class="stat-card tone-${c.tone}">
        <div class="stat-top">
          <span class="stat-icon"><svg class="ico"><use href="#${c.icon}"/></svg></span>
          <span class="stat-label">${c.label}</span>
        </div>
        <div class="stat-value">${c.value}</div>
        ${c.sub ? `<div class="stat-sub">${c.sub}</div>` : ''}
      </div>
    `).join('');
  }

  function renderDonut() {
    const s = stats();
    const order = ['new', 'agreed', 'sold', 'refused', 'noanswer', 'callback'];
    const total = s.total;
    const R = 46;
    const C = 2 * Math.PI * R;

    let offset = 0;
    const segments = order
      .map((key) => ({ key, count: s[key] || 0, meta: STATUS[key], color: TONE_COLOR[STATUS[key].tone] }))
      .filter((seg) => seg.count > 0)
      .map((seg) => {
        const len = total ? (C * seg.count) / total : 0;
        const circle = `<circle class="seg" cx="60" cy="60" r="${R}" fill="none" stroke="${seg.color}"
          stroke-width="10" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}"/>`;
        offset += len;
        return circle;
      })
      .join('');

    const svg = $('#donut');
    if (svg) {
      svg.innerHTML = `<circle cx="60" cy="60" r="${R}" fill="none" stroke="var(--track)" stroke-width="10"/>` + segments;
    }

    const pct = total ? Math.round((s.called / total) * 100) : 0;
    $('#donutPercent').textContent = pct + '%';
    $('#donutHint').textContent = `${s.called} из ${total}`;

    const legend = $('#donutLegend');
    if (legend) {
      legend.innerHTML = order.map((key) => {
        const meta = STATUS[key];
        const count = s[key] || 0;
        const share = total ? Math.round((count / total) * 100) : 0;
        return `<li class="tone-${meta.tone}">
          <span class="dot"></span>
          <span class="lg-name">${meta.label}</span>
          <span class="lg-count">${count}</span>
          <span class="lg-pct">${share}%</span>
        </li>`;
      }).join('');
    }
  }

  function renderProgress() {
    const s = stats();
    const pct = s.total ? Math.round((s.called / s.total) * 100) : 0;
    $('#progressCalled').textContent = String(s.called);
    $('#progressLeft').textContent = String(s.total - s.called);
    $('#progressHint').textContent = pct + '%';
    $('#progressFill').style.width = pct + '%';
    $('#convValue').textContent = s.called ? s.conversion + '%' : '—';
    const bar = $('#progressBar');
    if (bar) bar.setAttribute('aria-valuenow', String(pct));
  }

  function callItemHTML(call, withDelete) {
    const meta = STATUS[call.result] || STATUS.new;
    const client = state.clients.find((c) => c.id === call.clientId);
    const name = call.clientName || (client && client.name) || 'Клиент';
    const sub = call.comment
      ? esc(call.comment)
      : (client && client.site ? esc(client.site) : 'Без комментария');

    return `<li class="call-item">
      <span class="call-icon tone-${meta.tone}"><svg class="ico"><use href="#${meta.icon}"/></svg></span>
      <div class="call-body">
        <div class="call-title">${esc(name)}<span class="pill tone-${meta.tone}">${meta.label}</span></div>
        <div class="call-sub">${sub}</div>
      </div>
      <span class="call-date">${fmtDate(call.date)}</span>
      ${withDelete ? `<button class="icon-btn danger" type="button" data-action="delete-call" data-id="${call.id}" aria-label="Удалить запись"><svg class="ico"><use href="#i-trash"/></svg></button>` : ''}
    </li>`;
  }

  function sortedCalls() {
    return [...state.calls].sort((a, b) => {
      const da = parseDate(a.createdAt) || parseDate(a.date) || new Date(0);
      const db = parseDate(b.createdAt) || parseDate(b.date) || new Date(0);
      return db - da;
    });
  }

  function renderRecent() {
    const list = $('#recentList');
    if (!list) return;
    const calls = sortedCalls().slice(0, 5);
    if (!calls.length) {
      list.innerHTML = `<li class="empty">
        <svg class="ico"><use href="#i-phone"/></svg>
        <strong>Пока нет звонков</strong>
        <span>Нажмите «Записать звонок» или один из быстрых результатов, чтобы начать учёт.</span>
      </li>`;
      return;
    }
    list.innerHTML = calls.map((c) => callItemHTML(c, false)).join('');
  }

  function renderClients() {
    const list = $('#clientList');
    if (!list) return;

    const q = ui.search.trim().toLowerCase();
    const filter = ui.clientFilter;

    const clients = state.clients.filter((c) => {
      if (filter !== 'all' && c.status !== filter) return false;
      if (!q) return true;
      return `${c.name} ${c.site} ${c.phone}`.toLowerCase().includes(q);
    });

    if (!clients.length) {
      list.innerHTML = `<div class="empty">
        <svg class="ico"><use href="#i-users"/></svg>
        <strong>Ничего не найдено</strong>
        <span>Измените поиск или добавьте нового клиента.</span>
      </div>`;
      return;
    }

    list.innerHTML = clients.map((c) => {
      const meta = STATUS[c.status] || STATUS.new;
      return `<div class="client-row" data-id="${c.id}">
        <div class="client-main">
          <span class="avatar tone-${meta.tone}">${esc(getInitials(c.name))}</span>
          <div class="client-names">
            <div class="client-name">${esc(c.name)}</div>
            <div class="client-site">${esc(c.site || 'Сайт не указан')}</div>
          </div>
        </div>
        <div class="phone">${c.phone ? esc(c.phone) : '—'}</div>
        <div class="cell-status">
          <span class="pill tone-${meta.tone}"><svg class="ico"><use href="#${meta.icon}"/></svg>${meta.label}</span>
        </div>
        <div class="updated">${fmtDateTime(c.updatedAt)}</div>
        <div class="cell-actions">
          <button class="icon-btn" type="button" data-action="call-client" data-id="${c.id}" title="Записать звонок" aria-label="Записать звонок"><svg class="ico"><use href="#i-phone"/></svg></button>
          <button class="icon-btn" type="button" data-action="edit-client" data-id="${c.id}" title="Изменить" aria-label="Изменить"><svg class="ico"><use href="#i-edit"/></svg></button>
          <button class="icon-btn danger" type="button" data-action="delete-client" data-id="${c.id}" title="Удалить" aria-label="Удалить"><svg class="ico"><use href="#i-trash"/></svg></button>
        </div>
      </div>`;
    }).join('');
  }

  function renderJournal() {
    const list = $('#journalList');
    if (!list) return;

    const filter = ui.journalFilter;
    const calls = sortedCalls().filter((c) => filter === 'all' || c.result === filter);

    if (!calls.length) {
      const text = filter === 'all'
        ? 'Запишите первый результат обзвона — он появится здесь.'
        : 'По этому фильтру записей нет.';
      list.innerHTML = `<li class="empty">
        <svg class="ico"><use href="#i-phone"/></svg>
        <strong>Журнал пуст</strong>
        <span>${text}</span>
      </li>`;
      return;
    }

    list.innerHTML = calls.map((c) => callItemHTML(c, true)).join('');
  }

  /* ======================= Навигация ======================= */

  function showView(view, push = true) {
    if (!['dashboard', 'clients', 'journal', 'settings'].includes(view)) view = 'dashboard';
    ui.view = view;

    $$('.view').forEach((el) => { el.hidden = el.id !== 'view-' + view; });
    $$('.nav-item').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.view === view));

    const content = $('#content');
    if (content) content.scrollTop = 0;

    if (push && location.hash !== '#' + view) {
      history.replaceState(null, '', '#' + view);
    }
  }

  /* ======================= Модальные окна ======================= */

  function openModal(el) {
    el.hidden = false;
    const first = el.querySelector('select, input, button');
    if (first) setTimeout(() => first.focus(), 40);
  }

  function closeModal(el) {
    if (!el) return;
    el.hidden = true;
  }

  function closeAllModals() {
    $$('.overlay').forEach((o) => { o.hidden = true; });
  }

  function openCallModal({ clientId = null, result = null } = {}) {
    if (!state.clients.length) {
      toast('Сначала добавьте хотя бы одного клиента');
      return;
    }

    const select = $('#callClient');
    const options = state.clients.map((c) => {
      const label = [c.name, c.site].filter(Boolean).join(' · ');
      return `<option value="${c.id}">${esc(label)}</option>`;
    });
    select.innerHTML = `<option value="" disabled selected>Выберите клиента</option>` + options.join('');

    ui.callClientId = clientId;
    ui.callResult = result;
    if (clientId) select.value = clientId;

    $('#callDate').value = todayISO();
    $('#callComment').value = '';

    $$('#callResults .result-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.result === result);
    });

    openModal($('#callModal'));
    if (!clientId) select.focus();
  }

  function openClientModal(id = null) {
    ui.editingClient = id || null;
    const isEdit = Boolean(id);
    $('#clientModalTitle').textContent = isEdit ? 'Изменить клиента' : 'Новый клиент';

    if (isEdit) {
      const c = state.clients.find((item) => item.id === id);
      if (!c) return;
      $('#clientName').value = c.name;
      $('#clientSite').value = c.site;
      $('#clientPhone').value = c.phone;
      $('#clientStatus').value = c.status;
      $('#clientComment').value = c.comment;
    } else {
      $('#clientName').value = '';
      $('#clientSite').value = '';
      $('#clientPhone').value = '';
      $('#clientStatus').value = 'new';
      $('#clientComment').value = '';
    }

    openModal($('#clientModal'));
    $('#clientName').focus();
  }

  function askConfirm({ title = 'Подтверждение', text, okLabel = 'Удалить', danger = true, onOk }) {
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    const ok = $('#confirmOk');
    ok.textContent = okLabel;
    ok.className = 'btn ' + (danger ? 'danger' : 'primary');
    confirmHandler = onOk;
    openModal($('#confirmModal'));
  }

  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  /* ======================= Действия ======================= */

  function addCall() {
    const clientId = $('#callClient').value;
    const client = state.clients.find((c) => c.id === clientId);
    if (!client) { toast('Выберите клиента'); return; }
    if (!ui.callResult) { toast('Выберите результат звонка'); return; }

    const date = $('#callDate').value || todayISO();
    const comment = $('#callComment').value.trim();
    const now = new Date().toISOString();

    state.calls.push({
      id: uid(),
      date,
      clientId: client.id,
      clientName: client.name,
      result: ui.callResult,
      comment,
      createdAt: now
    });

    client.status = ui.callResult;
    client.updatedAt = now;

    save();
    renderAll();
    closeModal($('#callModal'));
    toast(`Записан результат: ${STATUS[ui.callResult].label} · ${client.name}`);
  }

  function saveClient() {
    const name = $('#clientName').value.trim();
    if (!name) {
      toast('Укажите имя клиента');
      $('#clientName').focus();
      return;
    }

    const now = new Date().toISOString();
    const payload = {
      name,
      site: $('#clientSite').value.trim(),
      phone: $('#clientPhone').value.trim(),
      status: $('#clientStatus').value,
      comment: $('#clientComment').value.trim(),
      updatedAt: now
    };

    if (ui.editingClient) {
      const client = state.clients.find((c) => c.id === ui.editingClient);
      if (client) Object.assign(client, payload);
      toast('Клиент обновлён');
    } else {
      state.clients.push({
        id: uid(),
        ...payload,
        createdAt: now
      });
      toast('Клиент добавлен');
    }

    ui.editingClient = null;
    save();
    renderAll();
    closeModal($('#clientModal'));
  }

  function deleteClient(id) {
    const client = state.clients.find((c) => c.id === id);
    if (!client) return;
    askConfirm({
      title: 'Удалить клиента?',
      text: `Клиент «${client.name}» будет удалён. Записи звонков останутся в журнале.`,
      okLabel: 'Удалить',
      onOk: () => {
        state.clients = state.clients.filter((c) => c.id !== id);
        save();
        renderAll();
        toast('Клиент удалён');
      }
    });
  }

  function deleteCall(id) {
    const call = state.calls.find((c) => c.id === id);
    if (!call) return;
    const meta = STATUS[call.result] || STATUS.new;
    askConfirm({
      title: 'Удалить запись?',
      text: `Результат «${meta.label}» от ${fmtDate(call.date)} будет удалён из журнала.`,
      okLabel: 'Удалить',
      onOk: () => {
        state.calls = state.calls.filter((c) => c.id !== id);

        if (call.clientId) {
          const client = state.clients.find((c) => c.id === call.clientId);
          if (client) {
            const last = sortedCalls().find((c) => c.clientId === client.id);
            client.status = last ? last.result : 'new';
            client.updatedAt = last ? last.createdAt : new Date().toISOString();
          }
        }

        save();
        renderAll();
        toast('Запись удалена');
      }
    });
  }

  /* ======================= Экспорт / импорт ======================= */

  function download(filename, content, type = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function toCSV(rows) {
    return '\uFEFF' + rows.map((row) =>
      row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')
    ).join('\r\n');
  }

  function exportClients() {
    const rows = [['Клиент', 'Сайт', 'Телефон', 'Статус', 'Комментарий', 'Обновлён']];
    state.clients.forEach((c) => {
      rows.push([c.name, c.site, c.phone, STATUS[c.status].label, c.comment, fmtDate(c.updatedAt)]);
    });
    download(`clients-${todayISO()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
    toast('CSV с клиентами сохранён');
  }

  function exportCalls() {
    const rows = [['Дата', 'Клиент', 'Результат', 'Комментарий']];
    sortedCalls().forEach((c) => {
      rows.push([fmtDate(c.date), c.clientName, STATUS[c.result].label, c.comment]);
    });
    download(`calls-${todayISO()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
    toast('CSV со звонками сохранён');
  }

  function backup() {
    const payload = {
      app: 'sales-summary',
      version: 1,
      exportedAt: new Date().toISOString(),
      clients: state.clients,
      calls: state.calls,
      settings: state.settings
    };
    download(`sales-backup-${todayISO()}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    toast('Резервная копия сохранена');
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let parsed;
      try {
        parsed = JSON.parse(String(reader.result));
      } catch (err) {
        toast('Не удалось прочитать файл');
        return;
      }
      if (!parsed || !Array.isArray(parsed.clients)) {
        toast('Это не резервная копия приложения');
        return;
      }
      askConfirm({
        title: 'Импортировать данные?',
        text: 'Текущие клиенты и журнал будут заменены данными из файла.',
        okLabel: 'Импортировать',
        danger: false,
        onOk: () => {
          state = normalizeState(parsed);
          save();
          applyTheme();
          renderAll();
          showView(ui.view, false);
          toast('Данные импортированы');
        }
      });
    };
    reader.onerror = () => toast('Не удалось прочитать файл');
    reader.readAsText(file);
  }

  function resetAll() {
    askConfirm({
      title: 'Сбросить всё?',
      text: 'Все клиенты и журнал звонков будут удалены. Вернётся стартовый список из 21 сайта.',
      okLabel: 'Сбросить',
      onOk: () => {
        state = seedState();
        save();
        applyTheme();
        renderAll();
        showView(ui.view, false);
        toast('Данные сброшены');
      }
    });
  }

  /* ======================= Синхронизация ======================= */

  const SYNC_STORE = 'sales-sync-v1';
  const SYNC_DEFAULTS = { url: '', key: '' };
  const SYNC_POLL_MS = 15000;

  const sync = {
    url: '',
    key: '',
    status: 'off',
    lastAt: 0,
    error: '',
    dirty: false,
    busy: false,
    pushTimer: null,
    pollTimer: null
  };

  function loadSyncConfig() {
    let cfg = { ...SYNC_DEFAULTS };
    try {
      const raw = localStorage.getItem(SYNC_STORE);
      if (raw) {
        const parsed = JSON.parse(raw) || {};
        cfg = {
          url: String(parsed.url || '').trim() || SYNC_DEFAULTS.url,
          key: String(parsed.key || '').trim() || SYNC_DEFAULTS.key
        };
      }
    } catch (err) {
      console.warn('Не удалось прочитать настройки синхронизации', err);
    }
    sync.url = cfg.url;
    sync.key = cfg.key;
  }

  function saveSyncConfig() {
    try {
      localStorage.setItem(SYNC_STORE, JSON.stringify({ url: sync.url, key: sync.key }));
    } catch (err) {
      console.warn('Не удалось сохранить настройки синхронизации', err);
    }
  }

  const syncReady = () => Boolean(sync.url && sync.key);
  const syncBase = () => sync.url.replace(/\/+$/, '');

  function timeHM(ms) {
    if (!ms) return '';
    return new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  async function syncRequest(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(syncBase() + path, {
        method: 'GET',
        signal: controller.signal,
        ...options,
        headers: {
          apikey: sync.key,
          Authorization: 'Bearer ' + sync.key,
          'Content-Type': 'application/json',
          ...(options.headers || {})
        }
      });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 140); } catch (err) { /* noop */ }
        throw new Error(res.status + (detail ? ' · ' + detail : ''));
      }
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function pullRemote() {
    const rows = await syncRequest('/rest/v1/app_state?id=eq.main&select=data', { method: 'GET' });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row || !row.data || !Array.isArray(row.data.clients)) return null;
    return row.data;
  }

  async function pushRemote() {
    await syncRequest('/rest/v1/app_state?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{
        id: 'main',
        data: { clients: state.clients, calls: state.calls, updatedAt: state.updatedAt }
      }])
    });
  }

  function adoptRemote(remote) {
    const theme = state.settings.theme;
    state = normalizeState({
      clients: remote.clients,
      calls: remote.calls,
      settings: { theme },
      updatedAt: Number(remote.updatedAt) || Date.now()
    });
    saveLocal();
    applyTheme();
    renderAll();
  }

  function friendlySyncError(err) {
    const msg = String(err && err.message ? err.message : err);
    if (/aborted|Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'нет сети';
    if (/40[13]|JWT|apikey|API key/i.test(msg)) return 'проверьте ключ доступа';
    if (/404|relation|app_state|schema/i.test(msg)) return 'таблица app_state не создана';
    return msg.slice(0, 90);
  }

  function setSyncStatus(status, error = '') {
    sync.status = status;
    sync.error = error;
    renderSync();
  }

  function renderSync() {
    const configured = syncReady();
    const urlInput = $('#syncUrl');
    const keyInput = $('#syncKey');
    if (urlInput && !urlInput.value && sync.url) urlInput.value = sync.url;
    if (keyInput && !keyInput.value && sync.key) keyInput.value = sync.key;

    let text = 'Только это устройство';
    let tone = 'off';

    if (configured) {
      if (sync.status === 'syncing') {
        text = 'Обмен данными…';
        tone = 'syncing';
      } else if (sync.status === 'error') {
        text = 'Нет связи с облаком, повторю позже';
        tone = 'error';
      } else if (sync.status === 'ok') {
        text = 'Синхронизировано · ' + timeHM(sync.lastAt);
        tone = 'ok';
      } else {
        text = 'Подключено, ждёт обмена';
        tone = 'off';
      }
      if (tone === 'error' && sync.error) text += ' (' + sync.error + ')';
    }

    const badge = $('#syncBadge');
    if (badge) {
      badge.textContent = configured ? text : 'Только это устройство';
      badge.dataset.state = tone;
    }

    const statusEl = $('#syncStatus');
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.dataset.state = tone;
      statusEl.title = sync.error || '';
    }

    const connectBtn = $('#syncConnect');
    const nowBtn = $('#syncNow');
    const offBtn = $('#syncDisconnect');
    if (connectBtn) connectBtn.hidden = configured;
    if (nowBtn) nowBtn.hidden = !configured;
    if (offBtn) offBtn.hidden = !configured;
  }

  function schedulePush() {
    if (!syncReady()) return;
    sync.dirty = true;
    clearTimeout(sync.pushTimer);
    sync.pushTimer = setTimeout(() => { syncNow(); }, 700);
  }

  async function syncNow() {
    if (!syncReady() || sync.busy) return;
    sync.busy = true;
    setSyncStatus('syncing');
    try {
      const remote = await pullRemote();
      const remoteAt = remote ? Number(remote.updatedAt) || 0 : 0;
      const localAt = Number(state.updatedAt) || 0;
      const remoteWins = Boolean(remote) && (state.pristine || (!sync.dirty && remoteAt > localAt));

      if (remoteWins) {
        adoptRemote(remote);
        sync.dirty = false;
      } else if (!remote || localAt > remoteAt || sync.dirty) {
        await pushRemote();
        sync.dirty = false;
      }

      sync.lastAt = Date.now();
      setSyncStatus('ok');
    } catch (err) {
      console.warn('Синхронизация не удалась', err);
      sync.dirty = true;
      setSyncStatus('error', friendlySyncError(err));
    } finally {
      sync.busy = false;
    }
  }

  function startSyncLoop() {
    if (!syncReady()) return;
    syncNow();
    clearInterval(sync.pollTimer);
    sync.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') syncNow();
    }, SYNC_POLL_MS);
  }

  function stopSyncLoop() {
    clearInterval(sync.pollTimer);
    sync.pollTimer = null;
    clearTimeout(sync.pushTimer);
    sync.pushTimer = null;
  }

  function connectSync() {
    const url = $('#syncUrl').value.trim().replace(/\/+$/, '');
    const key = $('#syncKey').value.trim();

    if (!/^https?:\/\/[^\s/]+[^\s]*$/i.test(url)) {
      toast('Нужен адрес вида https://xxxx.supabase.co');
      $('#syncUrl').focus();
      return;
    }
    if (key.length < 24) {
      toast('Ключ выглядит слишком коротким — скопируйте anon public');
      $('#syncKey').focus();
      return;
    }

    sync.url = url;
    sync.key = key;
    saveSyncConfig();
    renderSync();
    startSyncLoop();
    toast('Синхронизация подключена');
  }

  function disconnectSync() {
    askConfirm({
      title: 'Отключить синхронизацию?',
      text: 'Данные останутся на этом устройстве, но перестанут обновляться на других. Адрес и ключ будут удалены.',
      okLabel: 'Отключить',
      onOk: () => {
        stopSyncLoop();
        sync.url = '';
        sync.key = '';
        sync.status = 'off';
        sync.error = '';
        sync.dirty = false;
        sync.lastAt = 0;
        saveSyncConfig();
        const urlInput = $('#syncUrl');
        const keyInput = $('#syncKey');
        if (urlInput) urlInput.value = '';
        if (keyInput) keyInput.value = '';
        renderSync();
        toast('Синхронизация отключена');
      }
    });
  }

  /* ======================= События ======================= */

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const navBtn = event.target.closest('[data-nav]');
      if (navBtn) {
        showView(navBtn.dataset.nav);
        return;
      }

      const closeBtn = event.target.closest('[data-close]');
      if (closeBtn) {
        const overlay = closeBtn.closest('.overlay');
        closeModal(overlay);
        return;
      }

      if (event.target.classList.contains('overlay')) {
        closeModal(event.target);
        return;
      }

      const actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;

      const { action, id, result } = actionBtn.dataset;
      switch (action) {
        case 'new-call':
          openCallModal();
          break;
        case 'quick-call':
          openCallModal({ result });
          break;
        case 'call-client':
          openCallModal({ clientId: id });
          break;
        case 'new-client':
          openClientModal();
          break;
        case 'edit-client':
          openClientModal(id);
          break;
        case 'delete-client':
          deleteClient(id);
          break;
        case 'delete-call':
          deleteCall(id);
          break;
        case 'export-clients':
          exportClients();
          break;
        case 'export-calls':
          exportCalls();
          break;
        case 'backup':
          backup();
          break;
        case 'import':
          $('#importFile').click();
          break;
        case 'reset':
          resetAll();
          break;
        default:
          break;
      }
    });

    $$('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => showView(btn.dataset.view));
    });

    window.addEventListener('hashchange', () => {
      showView(location.hash.slice(1) || 'dashboard', false);
    });

    $('#themeToggle').addEventListener('click', () => {
      state.settings.theme = resolveTheme() === 'dark' ? 'light' : 'dark';
      saveLocal();
      applyTheme();
    });

    $$('#themeSegmented button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.theme = btn.dataset.themeChoice;
        saveLocal();
        applyTheme();
      });
    });

    darkQuery.addEventListener('change', () => {
      if (state.settings.theme === 'system') applyTheme();
    });

    $('#callResults').addEventListener('click', (event) => {
      const btn = event.target.closest('.result-btn');
      if (!btn) return;
      ui.callResult = btn.dataset.result;
      $$('#callResults .result-btn').forEach((item) => {
        item.classList.toggle('is-active', item === btn);
      });
    });

    $('#callForm').addEventListener('submit', (event) => {
      event.preventDefault();
      addCall();
    });

    $('#clientForm').addEventListener('submit', (event) => {
      event.preventDefault();
      saveClient();
    });

    $('#clientSearch').addEventListener('input', (event) => {
      ui.search = event.target.value;
      renderClients();
    });

    $('#clientFilter').addEventListener('change', (event) => {
      ui.clientFilter = event.target.value;
      renderClients();
    });

    $('#journalChips').addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      ui.journalFilter = chip.dataset.filter;
      $$('#journalChips .chip').forEach((item) => {
        const active = item === chip;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-selected', String(active));
      });
      renderJournal();
    });

    $('#confirmOk').addEventListener('click', () => {
      const handler = confirmHandler;
      confirmHandler = null;
      closeModal($('#confirmModal'));
      if (handler) handler();
    });

    $('#confirmCancel').addEventListener('click', () => {
      confirmHandler = null;
      closeModal($('#confirmModal'));
    });

    $('#importFile').addEventListener('change', (event) => {
      const file = event.target.files && event.target.files[0];
      if (file) importBackup(file);
      event.target.value = '';
    });

    $('#installBtn').addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt();
      try { await installPrompt.userChoice; } catch (err) { /* noop */ }
      installPrompt = null;
      $('#installBtn').hidden = true;
    });

    $('#syncConnect').addEventListener('click', connectSync);

    $('#syncNow').addEventListener('click', () => {
      if (!syncReady()) return;
      toast('Синхронизирую…');
      syncNow();
    });

    $('#syncDisconnect').addEventListener('click', disconnectSync);

    window.addEventListener('online', () => {
      if (syncReady()) syncNow();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && syncReady()) syncNow();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const open = $$('.overlay').filter((o) => !o.hidden);
      if (open.length) {
        closeModal(open[open.length - 1]);
        confirmHandler = null;
      }
    });
  }

  /* ======================= PWA ======================= */

  function initPWA() {
    if (location.protocol === 'file:') {
      const hint = $('#pwaHint');
      if (hint) hint.textContent = 'Чтобы установить приложение, откройте его по адресу http(s), а не как файл.';
      return;
    }

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('Service worker не зарегистрирован:', err);
        });
      });
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      installPrompt = event;
      const btn = $('#installBtn');
      if (btn) btn.hidden = false;
    });
  }

  /* ======================= Старт ======================= */

  function init() {
    state = loadState();
    loadSyncConfig();
    saveLocal();
    applyTheme();
    bindEvents();
    renderAll();
    showView(location.hash.slice(1) || 'dashboard', false);
    initPWA();
    startSyncLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
