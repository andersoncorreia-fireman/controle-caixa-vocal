(() => {
  'use strict';

  const MONTHS = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
  const MONTH_LABELS = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const VOICE_SECTIONS = ['Soprano','Contralto','Tenor','Baixo'];

  const state = {
    tab: 'resumo',
    year: 2026,
    voiceSection: 'Soprano',
    peopleKind: 'contribuicao', // 'contribuicao' | 'lanches'
    editingExpenseId: null,
    cache: {
      voice: {}, // key: section-year
      people: {}, // key: kind-year
    }
  };

  // ---------- Utilities ----------
  const $ = (id) => document.getElementById(id);
  const qsa = (sel, ctx=document) => Array.from(ctx.querySelectorAll(sel));

  function fmtBRL(value) {
    const n = Number(value || 0);
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtNumber(value) {
    const n = Number(value || 0);
    if (Number.isNaN(n)) return '0';
    // show integer when whole, else 2 decimals
    if (Math.abs(n - Math.round(n)) < 0.000001) return String(Math.round(n));
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function parseAmountInput(raw) {
    if (raw === null || raw === undefined) return 0;
    let s = String(raw).trim();
    if (!s) return 0;
    s = s.replace(/R\$\s?/g, '').replace(/\s/g, '');
    // If has comma, treat as decimal separator (pt-BR)
    if (s.includes(',')) {
      s = s.replace(/\./g, '').replace(',', '.');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : 0;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type = '') {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show ' + (type || '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.classList.remove('show'); }, 2600);
  }

  async function api(url, options = {}) {
    const opts = {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    };
    const res = await fetch(url, opts);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = (data && data.error) || `Erro (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function monthName(m) {
    return MONTHS[(m - 1)] || '';
  }

  function formatDateBR(dateStr) {
    if (!dateStr) return '—';
    const s = String(dateStr).slice(0, 10);
    const parts = s.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return s;
  }

  function todayISO() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  }

  // ---------- Tabs ----------
  function showTab(tab) {
    state.tab = tab;
    qsa('.tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    qsa('.tab-panel').forEach(p => p.classList.remove('active'));

    if (tab === 'resumo') {
      $('tab-resumo').classList.add('active');
      loadSummary();
      return;
    }
    if (tab === 'dashboard') {
      $('tab-dashboard').classList.add('active');
      loadDashboard();
      return;
    }
    if (VOICE_SECTIONS.includes(tab)) {
      state.voiceSection = tab;
      $('tab-voice').classList.add('active');
      $('voiceTitle').textContent = tab;
      $('voiceKicker').textContent = 'Recebimentos mensais';
      loadVoiceSection(tab);
      return;
    }
    if (tab === 'contribuicao' || tab === 'lanches') {
      state.peopleKind = tab;
      $('tab-people').classList.add('active');
      $('peopleTitle').textContent = tab === 'contribuicao' ? 'Contribuição' : 'Lanches';
      loadPeople(tab);
      return;
    }
    if (tab === 'saidas') {
      $('tab-saidas').classList.add('active');
      loadExpenses();
      return;
    }
  }

  // ---------- Summary ----------
  async function loadSummary() {
    try {
      const data = await api(`/api/summary?year=${state.year}`);
      renderSummary(data);
    } catch (e) {
      console.error(e);
      toast('Não foi possível carregar o resumo: ' + e.message, 'error');
    }
  }

  function renderSummary(data) {
    $('statEntradas').textContent = fmtBRL(data.totals.entradas);
    $('statSaidas').textContent = fmtBRL(data.totals.saidas);
    const saldoAcum = (data.totals.saldo_acumulado != null) ? data.totals.saldo_acumulado : data.totals.saldo;
    $('statSaldo').textContent = fmtBRL(saldoAcum);
    const carryover = Number(data.carryover || 0);
    const statNote = document.querySelector('#tab-resumo .stat-card-balance .stat-note');
    if (statNote) {
      statNote.textContent = carryover !== 0
        ? `Inclui saldo anterior de ${fmtBRL(carryover)}`
        : 'Entradas − Saídas';
    }

    const tbody = $('summaryBody');
    let carryoverRow = '';
    if (carryover !== 0) {
      const cls = carryover > 0 ? 'positive' : 'negative';
      carryoverRow = `
        <tr class="carryover-row">
          <td><strong>Saldo anterior</strong></td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num" style="color:#A8B5B2">—</td>
          <td class="num ${cls}">${fmtBRL(carryover)}</td>
          <td class="num ${cls}">${fmtBRL(carryover)}</td>
        </tr>
      `;
    }
    tbody.innerHTML = carryoverRow + data.months.map(row => {
      const saldoClass = row.saldo > 0 ? 'positive' : (row.saldo < 0 ? 'negative' : '');
      const acumClass = row.saldo_acumulado > 0 ? 'positive' : (row.saldo_acumulado < 0 ? 'negative' : '');
      return `
        <tr>
          <td><strong>${row.month_name}</strong></td>
          <td class="num">${fmtMoneyCell(row.soprano)}</td>
          <td class="num">${fmtMoneyCell(row.contralto)}</td>
          <td class="num">${fmtMoneyCell(row.tenor)}</td>
          <td class="num">${fmtMoneyCell(row.baixo)}</td>
          <td class="num">${fmtMoneyCell(row.contribuicao)}</td>
          <td class="num">${fmtMoneyCell(row.lanches)}</td>
          <td class="num col-entradas">${fmtMoneyCell(row.entradas)}</td>
          <td class="num col-saidas">${fmtMoneyCell(row.saidas)}</td>
          <td class="num col-saldo ${saldoClass}">${fmtBRL(row.saldo)}</td>
          <td class="num col-acum ${acumClass}">${fmtBRL(row.saldo_acumulado)}</td>
        </tr>
      `;
    }).join('');

    const t = data.totals;
    const saldoAcumTotal = (t.saldo_acumulado != null) ? t.saldo_acumulado : t.saldo;
    $('summaryFoot').innerHTML = `
      <tr>
        <td class="foot-label">Total anual</td>
        <td class="num">${fmtBRL(t.soprano)}</td>
        <td class="num">${fmtBRL(t.contralto)}</td>
        <td class="num">${fmtBRL(t.tenor)}</td>
        <td class="num">${fmtBRL(t.baixo)}</td>
        <td class="num">${fmtBRL(t.contribuicao)}</td>
        <td class="num">${fmtBRL(t.lanches)}</td>
        <td class="num col-entradas">${fmtBRL(t.entradas)}</td>
        <td class="num col-saidas">${fmtBRL(t.saidas)}</td>
        <td class="num col-saldo">${fmtBRL(t.saldo)}</td>
        <td class="num col-acum">${fmtBRL(saldoAcumTotal)}</td>
      </tr>
    `;
  }

  function fmtMoneyCell(v) {
    const n = Number(v || 0);
    if (Math.abs(n) < 0.000001) return '<span style="color:#A8B5B2">—</span>';
    return fmtBRL(n);
  }


  // ---------- Voice sections ----------
  async function loadVoiceSection(section) {
    try {
      const data = await api(`/api/members?section=${encodeURIComponent(section)}&year=${state.year}`);
      renderVoiceTable(section, data.members || []);
    } catch (e) {
      console.error(e);
      toast('Erro ao carregar ' + section + ': ' + e.message, 'error');
    }
  }

  function renderVoiceTable(section, members) {
    const tbody = $('voiceBody');
    if (!members.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="16">Nenhum nome cadastrado nesta seção. Use "Adicionar nome" para começar.</td></tr>`;
      $('voiceFoot').innerHTML = '';
      return;
    }

    tbody.innerHTML = members.map((m, idx) => {
      const monthCells = Array.from({length: 12}, (_, i) => {
        const month = i + 1;
        const val = Number(m.months[String(month)] || 0);
        return `
          <td class="num">
            <input
              class="cell-input ${val ? 'has-value' : 'zero'}"
              type="text"
              inputmode="decimal"
              value="${val ? fmtNumber(val) : ''}"
              placeholder="0"
              data-kind="voice"
              data-member-id="${m.id}"
              data-month="${month}"
              aria-label="${escapeHtml(m.name)} ${MONTH_LABELS[i]}"
            >
          </td>`;
      }).join('');

      return `
        <tr data-member-id="${m.id}">
          <td class="col-num">${idx + 1}</td>
          <td class="col-name">
            <input
              class="name-input"
              type="text"
              value="${escapeHtml(m.name)}"
              data-kind="voice-name"
              data-member-id="${m.id}"
              aria-label="Nome"
            >
          </td>
          ${monthCells}
          <td class="num col-total" id="voice-total-${m.id}">${fmtBRL(m.total)}</td>
          <td class="col-actions">
            <button class="icon-btn" title="Remover" data-action="delete-member" data-id="${m.id}" data-name="${escapeHtml(m.name)}" aria-label="Remover ${escapeHtml(m.name)}">✕</button>
          </td>
        </tr>
      `;
    }).join('');

    renderVoiceFoot(members);
    bindVoiceInputs();
  }

  function renderVoiceFoot(members) {
    const totals = Array(12).fill(0);
    let grand = 0;
    members.forEach(m => {
      for (let i = 1; i <= 12; i++) {
        const v = Number(m.months[String(i)] || 0);
        totals[i-1] += v;
        grand += v;
      }
    });
    $('voiceFoot').innerHTML = `
      <tr>
        <td></td>
        <td class="foot-label">Total mensal</td>
        ${totals.map(t => `<td class="num">${t ? fmtBRL(t) : '<span style="color:#A8B5B2">—</span>'}</td>`).join('')}
        <td class="num col-total">${fmtBRL(grand)}</td>
        <td></td>
      </tr>
    `;
  }

  function bindVoiceInputs() {
    // month cells
    qsa('input[data-kind="voice"]', $('voiceBody')).forEach(input => {
      input.addEventListener('focus', () => input.select());
      input.addEventListener('blur', onVoiceAmountBlur);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      });
    });
    // names
    qsa('input[data-kind="voice-name"]', $('voiceBody')).forEach(input => {
      input.addEventListener('blur', onVoiceNameBlur);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      });
    });
    // delete
    qsa('[data-action="delete-member"]', $('voiceBody')).forEach(btn => {
      btn.addEventListener('click', onDeleteMember);
    });
  }

  async function onVoiceAmountBlur(e) {
    const input = e.target;
    const memberId = Number(input.dataset.memberId);
    const month = Number(input.dataset.month);
    const amount = parseAmountInput(input.value);
    const original = input.dataset.savedValue;

    // normalize display
    input.value = amount ? fmtNumber(amount) : '';
    input.classList.toggle('has-value', amount > 0);
    input.classList.toggle('zero', amount === 0);

    // avoid unnecessary saves
    const normalized = String(amount);
    if (original === normalized) return;

    input.classList.add('saving');
    try {
      await api('/api/voice-payments', {
        method: 'PUT',
        body: JSON.stringify({ member_id: memberId, year: state.year, month, amount })
      });
      input.dataset.savedValue = normalized;
      input.classList.remove('saving');
      input.classList.add('saved');
      setTimeout(() => input.classList.remove('saved'), 600);
      // update row total & footer
      await refreshVoiceTotals(memberId);
    } catch (err) {
      input.classList.remove('saving');
      toast('Erro ao salvar: ' + err.message, 'error');
    }
  }

  async function onVoiceNameBlur(e) {
    const input = e.target;
    const memberId = Number(input.dataset.memberId);
    const name = input.value.trim();
    const original = input.dataset.savedName;
    if (!name) {
      toast('O nome não pode ficar vazio.', 'error');
      input.value = original || '';
      return;
    }
    if (original === name) return;
    try {
      await api(`/api/members/${memberId}`, {
        method: 'PUT',
        body: JSON.stringify({ name })
      });
      input.dataset.savedName = name;
      toast('Nome atualizado.', 'success');
    } catch (err) {
      toast('Erro ao atualizar nome: ' + err.message, 'error');
    }
  }

  async function refreshVoiceTotals(memberId) {
    // Recompute row total from inputs in the row
    const row = document.querySelector(`tr[data-member-id="${memberId}"]`);
    if (!row) return;
    let total = 0;
    qsa('input[data-kind="voice"]', row).forEach(inp => { total += parseAmountInput(inp.value); });
    const totalCell = $(`voice-total-${memberId}`);
    if (totalCell) totalCell.textContent = fmtBRL(total);
    // recompute footer
    const members = [];
    qsa('#voiceBody tr[data-member-id]').forEach(tr => {
      const m = { months: {} };
      qsa('input[data-kind="voice"]', tr).forEach(inp => {
        m.months[inp.dataset.month] = parseAmountInput(inp.value);
      });
      members.push(m);
    });
    renderVoiceFoot(members);
  }

  async function onDeleteMember(e) {
    const btn = e.currentTarget;
    const id = Number(btn.dataset.id);
    const name = btn.dataset.name || 'este membro';
    if (!confirm(`Remover "${name}" e todos os lançamentos desta seção?`)) return;
    try {
      await api(`/api/members/${id}`, { method: 'DELETE' });
      toast('Removido.', 'success');
      loadVoiceSection(state.voiceSection);
    } catch (err) {
      toast('Erro ao remover: ' + err.message, 'error');
    }
  }

  async function addMember() {
    const name = prompt(`Nome do novo membro (${state.voiceSection}):`);
    if (!name || !name.trim()) return;
    try {
      await api('/api/members', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), section: state.voiceSection })
      });
      toast('Membro adicionado.', 'success');
      loadVoiceSection(state.voiceSection);
    } catch (err) {
      toast('Erro ao adicionar: ' + err.message, 'error');
    }
  }


  // ---------- Contribution / Lanches (people grids) ----------
  function peopleConfig(kind) {
    if (kind === 'contribuicao') {
      return {
        listUrl: (year) => `/api/contributions?year=${year}`,
        createUrl: '/api/contributions',
        updateUrl: (id) => `/api/contributions/${id}`,
        deleteUrl: (id) => `/api/contributions/${id}`,
        paymentUrl: '/api/contributions/payment',
        idField: 'person_id',
        label: 'Contribuição',
      };
    }
    return {
      listUrl: (year) => `/api/snacks?year=${year}`,
      createUrl: '/api/snacks',
      updateUrl: (id) => `/api/snacks/${id}`,
      deleteUrl: (id) => `/api/snacks/${id}`,
      paymentUrl: '/api/snacks/payment',
      idField: 'person_id',
      label: 'Lanches',
    };
  }

  async function loadPeople(kind) {
    const cfg = peopleConfig(kind);
    try {
      const data = await api(cfg.listUrl(state.year));
      renderPeopleTable(kind, data.items || []);
    } catch (e) {
      console.error(e);
      toast('Erro ao carregar: ' + e.message, 'error');
    }
  }

  function renderPeopleTable(kind, items) {
    const tbody = $('peopleBody');
    if (!items.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="16">Nenhum nome cadastrado. Use "Adicionar nome" para começar.</td></tr>`;
      $('peopleFoot').innerHTML = '';
      return;
    }
    tbody.innerHTML = items.map((m, idx) => {
      const monthCells = Array.from({length: 12}, (_, i) => {
        const month = i + 1;
        const val = Number(m.months[String(month)] || 0);
        return `
          <td class="num">
            <input
              class="cell-input ${val ? 'has-value' : 'zero'}"
              type="text"
              inputmode="decimal"
              value="${val ? fmtNumber(val) : ''}"
              placeholder="0"
              data-kind="people"
              data-person-id="${m.id}"
              data-month="${month}"
              aria-label="${escapeHtml(m.name)} ${MONTH_LABELS[i]}"
            >
          </td>`;
      }).join('');

      return `
        <tr data-person-id="${m.id}">
          <td class="col-num">${idx + 1}</td>
          <td class="col-name">
            <input class="name-input" type="text" value="${escapeHtml(m.name)}" data-kind="people-name" data-person-id="${m.id}">
          </td>
          ${monthCells}
          <td class="num col-total" id="people-total-${m.id}">${fmtBRL(m.total)}</td>
          <td class="col-actions">
            <button class="icon-btn" title="Remover" data-action="delete-person" data-id="${m.id}" data-name="${escapeHtml(m.name)}">✕</button>
          </td>
        </tr>
      `;
    }).join('');

    renderPeopleFoot(items);
    bindPeopleInputs(kind);
  }

  function renderPeopleFoot(items) {
    const totals = Array(12).fill(0);
    let grand = 0;
    items.forEach(m => {
      for (let i = 1; i <= 12; i++) {
        const v = Number(m.months[String(i)] || 0);
        totals[i-1] += v;
        grand += v;
      }
    });
    $('peopleFoot').innerHTML = `
      <tr>
        <td></td>
        <td class="foot-label">Total mensal</td>
        ${totals.map(t => `<td class="num">${t ? fmtBRL(t) : '<span style="color:#A8B5B2">—</span>'}</td>`).join('')}
        <td class="num col-total">${fmtBRL(grand)}</td>
        <td></td>
      </tr>
    `;
  }

  function bindPeopleInputs(kind) {
    const cfg = peopleConfig(kind);
    qsa('input[data-kind="people"]', $('peopleBody')).forEach(input => {
      input.addEventListener('focus', () => input.select());
      input.addEventListener('blur', async (e) => {
        const inp = e.target;
        const personId = Number(inp.dataset.personId);
        const month = Number(inp.dataset.month);
        const amount = parseAmountInput(inp.value);
        const original = inp.dataset.savedValue;
        inp.value = amount ? fmtNumber(amount) : '';
        inp.classList.toggle('has-value', amount > 0);
        inp.classList.toggle('zero', amount === 0);
        const normalized = String(amount);
        if (original === normalized) return;
        inp.classList.add('saving');
        try {
          const payload = { month, amount };
          payload[cfg.idField] = personId;
          await api(cfg.paymentUrl, { method: 'PUT', body: JSON.stringify(payload) });
          inp.dataset.savedValue = normalized;
          inp.classList.remove('saving');
          inp.classList.add('saved');
          setTimeout(() => inp.classList.remove('saved'), 600);
          refreshPeopleTotals(personId);
        } catch (err) {
          inp.classList.remove('saving');
          toast('Erro ao salvar: ' + err.message, 'error');
        }
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    });

    qsa('input[data-kind="people-name"]', $('peopleBody')).forEach(input => {
      input.addEventListener('blur', async (e) => {
        const inp = e.target;
        const personId = Number(inp.dataset.personId);
        const name = inp.value.trim();
        const original = inp.dataset.savedName;
        if (!name) { toast('O nome não pode ficar vazio.', 'error'); inp.value = original || ''; return; }
        if (original === name) return;
        try {
          await api(cfg.updateUrl(personId), { method: 'PUT', body: JSON.stringify({ name }) });
          inp.dataset.savedName = name;
          toast('Nome atualizado.', 'success');
        } catch (err) {
          toast('Erro ao atualizar nome: ' + err.message, 'error');
        }
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    });

    qsa('[data-action="delete-person"]', $('peopleBody')).forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const name = btn.dataset.name || 'este registro';
        if (!confirm(`Remover "${name}"?`)) return;
        try {
          await api(cfg.deleteUrl(id), { method: 'DELETE' });
          toast('Removido.', 'success');
          loadPeople(state.peopleKind);
        } catch (err) {
          toast('Erro ao remover: ' + err.message, 'error');
        }
      });
    });
  }

  function refreshPeopleTotals(personId) {
    const row = document.querySelector(`tr[data-person-id="${personId}"]`);
    if (!row) return;
    let total = 0;
    qsa('input[data-kind="people"]', row).forEach(inp => { total += parseAmountInput(inp.value); });
    const totalCell = $(`people-total-${personId}`);
    if (totalCell) totalCell.textContent = fmtBRL(total);
    const items = [];
    qsa('#peopleBody tr[data-person-id]').forEach(tr => {
      const m = { months: {} };
      qsa('input[data-kind="people"]', tr).forEach(inp => { m.months[inp.dataset.month] = parseAmountInput(inp.value); });
      items.push(m);
    });
    renderPeopleFoot(items);
  }

  async function addPerson() {
    const cfg = peopleConfig(state.peopleKind);
    const label = state.peopleKind === 'contribuicao' ? 'Contribuição' : 'Lanches';
    const name = prompt(`Nome para ${label}:`);
    if (!name || !name.trim()) return;
    try {
      await api(cfg.createUrl, { method: 'POST', body: JSON.stringify({ name: name.trim(), year: state.year }) });
      toast('Adicionado.', 'success');
      loadPeople(state.peopleKind);
    } catch (err) {
      toast('Erro ao adicionar: ' + err.message, 'error');
    }
  }

  // ---------- Expenses ----------
  async function loadExpenses() {
    try {
      const data = await api(`/api/expenses?year=${state.year}`);
      renderExpenses(data.items || [], data.total || 0);
    } catch (e) {
      console.error(e);
      toast('Erro ao carregar saídas: ' + e.message, 'error');
    }
  }

  function renderExpenses(items, total) {
    $('expensesTotal').textContent = fmtBRL(total);
    const tbody = $('expensesBody');
    if (!items.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="7">Nenhuma saída registrada para este ano.</td></tr>`;
      return;
    }
    tbody.innerHTML = items.map(it => `
      <tr>
        <td>${formatDateBR(it.date)}</td>
        <td>${escapeHtml(it.description || '—')}</td>
        <td>${it.category ? `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#F0F4F2;color:#4E615D;font-size:12px;font-weight:600;">${escapeHtml(it.category)}</span>` : '<span style="color:#A8B5B2">—</span>'}</td>
        <td class="num amount-cell">${fmtBRL(it.amount)}</td>
        <td class="num">${it.month ? monthName(it.month) : '—'}</td>
        <td style="color:#6A7A76;">${escapeHtml(it.notes || '')}</td>
        <td class="col-actions">
          <button class="icon-btn icon-btn-edit" title="Editar" data-action="edit-expense" data-id="${it.id}">✎</button>
          <button class="icon-btn" title="Excluir" data-action="delete-expense" data-id="${it.id}">✕</button>
        </td>
      </tr>
    `).join('');

    // store items for edit lookup
    renderExpenses._items = items;

    qsa('[data-action="edit-expense"]', tbody).forEach(btn => {
      btn.addEventListener('click', () => startEditExpense(Number(btn.dataset.id)));
    });
    qsa('[data-action="delete-expense"]', tbody).forEach(btn => {
      btn.addEventListener('click', () => deleteExpense(Number(btn.dataset.id)));
    });
  }

  function startEditExpense(id) {
    const items = renderExpenses._items || [];
    const it = items.find(x => x.id === id);
    if (!it) return;
    state.editingExpenseId = id;
    $('expDate').value = it.date ? String(it.date).slice(0,10) : '';
    $('expDesc').value = it.description || '';
    $('expCat').value = it.category || '';
    $('expAmount').value = it.amount != null ? Number(it.amount) : '';
    $('expNotes').value = it.notes || '';
    $('btnSaveExpense').textContent = 'Salvar alteração';
    $('expenseEditHint').style.display = 'block';
    $('expDesc').focus();
    window.scrollTo({ top: $('tab-saidas').offsetTop - 20, behavior: 'smooth' });
  }

  function cancelEditExpense() {
    state.editingExpenseId = null;
    $('expenseForm').reset();
    $('expDate').value = todayISO();
    $('btnSaveExpense').textContent = 'Registrar saída';
    $('expenseEditHint').style.display = 'none';
  }

  async function deleteExpense(id) {
    if (!confirm('Excluir esta saída?')) return;
    try {
      await api(`/api/expenses/${id}`, { method: 'DELETE' });
      toast('Saída excluída.', 'success');
      if (state.editingExpenseId === id) cancelEditExpense();
      loadExpenses();
    } catch (err) {
      toast('Erro ao excluir: ' + err.message, 'error');
    }
  }

  async function onSubmitExpense(e) {
    e.preventDefault();
    const payload = {
      date: $('expDate').value || null,
      description: $('expDesc').value.trim(),
      category: $('expCat').value.trim(),
      amount: parseAmountInput($('expAmount').value),
      notes: $('expNotes').value.trim(),
    };
    if (!payload.description) { toast('Informe a descrição.', 'error'); return; }
    if (!(payload.amount > 0)) { toast('Informe um valor maior que zero.', 'error'); return; }

    try {
      if (state.editingExpenseId) {
        await api(`/api/expenses/${state.editingExpenseId}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Saída atualizada.', 'success');
      } else {
        await api('/api/expenses', { method: 'POST', body: JSON.stringify(payload) });
        toast('Saída registrada.', 'success');
      }
      cancelEditExpense();
      loadExpenses();
    } catch (err) {
      toast('Erro ao salvar: ' + err.message, 'error');
    }
  }

  // ---------- Dashboard / Relatório ----------
  async function loadDashboard() {
    try {
      const [summary, expensesData] = await Promise.all([
        api(`/api/summary?year=${state.year}`),
        api(`/api/expenses?year=${state.year}`)
      ]);
      renderDashboard(summary, expensesData.items || []);
    } catch (e) {
      console.error(e);
      toast('Erro ao carregar dashboard: ' + e.message, 'error');
    }
  }

  function renderDashboard(summary, expenses) {
    const t = summary.totals;
    const carryover = Number(summary.carryover || t.saldo_anterior || 0);
    const saldoAcum = (t.saldo_acumulado != null) ? t.saldo_acumulado : (t.saldo + carryover);
    $('dashEntradas').textContent = fmtBRL(t.entradas);
    $('dashSaidas').textContent = fmtBRL(t.saidas);
    $('dashSaldo').textContent = fmtBRL(saldoAcum);
    $('dashEntradasNote').textContent = `No ano de ${summary.year}`;
    $('dashSaidasNote').textContent = `${expenses.length} lançamento(s) no ano`;
    $('dashSaldoNote').textContent = carryover !== 0
      ? `Inclui saldo anterior de ${fmtBRL(carryover)}`
      : (t.saldo >= 0 ? 'Saldo positivo no ano' : 'Saldo negativo no ano');

    // best month
    let best = null;
    summary.months.forEach(m => {
      if (!best || m.entradas > best.entradas) best = m;
    });
    if (best && best.entradas > 0) {
      $('dashMelhorMes').textContent = best.month_name;
      $('dashMelhorMesNote').textContent = fmtBRL(best.entradas) + ' em entradas';
    } else {
      $('dashMelhorMes').textContent = '—';
      $('dashMelhorMesNote').textContent = 'Sem entradas no período';
    }

    renderMonthlyChart(summary.months);
    renderSourceChart(t);
    renderCategoryReport(expenses);
    renderConsolidatedReport(t);
    renderReportTable(summary);
  }

  function renderMonthlyChart(months) {
    const maxVal = Math.max(1, ...months.map(m => Math.max(Number(m.entradas || 0), Number(m.saidas || 0))));
    $('chartMonthly').innerHTML = months.map(m => {
      const ent = Number(m.entradas || 0);
      const sai = Number(m.saidas || 0);
      const hIn = Math.max(ent > 0 ? 4 : 2, Math.round((ent / maxVal) * 190));
      const hOut = Math.max(sai > 0 ? 4 : 2, Math.round((sai / maxVal) * 190));
      const inLabel = ent > 0 ? fmtNumber(ent) : '';
      const outLabel = sai > 0 ? fmtNumber(sai) : '';
      return `
        <div class="bar-group">
          <div class="bars">
            <div class="bar-col">
              <span class="bar-num bar-num-in" title="Entradas: ${fmtBRL(ent)}">${inLabel}</span>
              <div class="bar bar-in" style="height:${hIn}px" title="Entradas: ${fmtBRL(ent)}"></div>
            </div>
            <div class="bar-col">
              <span class="bar-num bar-num-out" title="Saídas: ${fmtBRL(sai)}">${outLabel}</span>
              <div class="bar bar-out" style="height:${hOut}px" title="Saídas: ${fmtBRL(sai)}"></div>
            </div>
          </div>
          <div class="bar-label">${m.month_name}</div>
        </div>
      `;
    }).join('');
  }

  function renderSourceChart(totals) {
    const items = [
      { name: 'Soprano', value: Number(totals.soprano || 0) },
      { name: 'Contralto', value: Number(totals.contralto || 0) },
      { name: 'Tenor', value: Number(totals.tenor || 0) },
      { name: 'Baixo', value: Number(totals.baixo || 0) },
      { name: 'Contribuição', value: Number(totals.contribuicao || 0) },
      { name: 'Lanches', value: Number(totals.lanches || 0) },
    ];
    const total = items.reduce((s, i) => s + i.value, 0) || 1;
    $('chartSources').innerHTML = items.map(it => {
      const pct = (it.value / total) * 100;
      return `
        <div class="source-row">
          <div class="source-row-top">
            <span class="source-name">${it.name}</span>
            <span class="source-val">${fmtBRL(it.value)}</span>
          </div>
          <div class="source-track">
            <div class="source-fill" style="width:${pct.toFixed(2)}%"></div>
          </div>
          <div class="source-meta">${pct.toFixed(1)}% do total de entradas</div>
        </div>
      `;
    }).join('');
  }

  function renderCategoryReport(expenses) {
    const map = new Map();
    let total = 0;
    expenses.forEach(e => {
      const cat = (e.category || 'Sem categoria').trim() || 'Sem categoria';
      const prev = map.get(cat) || { name: cat, count: 0, total: 0 };
      prev.count += 1;
      prev.total += Number(e.amount || 0);
      total += Number(e.amount || 0);
      map.set(cat, prev);
    });
    const rows = Array.from(map.values()).sort((a,b) => b.total - a.total);
    const tbody = $('categoryReportBody');
    if (!rows.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="4">Nenhuma despesa registrada no ano.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map(r => {
      const pct = total > 0 ? (r.total / total) * 100 : 0;
      return `
        <tr>
          <td>${escapeHtml(r.name)}</td>
          <td class="num">${r.count}</td>
          <td class="num">${fmtBRL(r.total)}</td>
          <td class="num">${pct.toFixed(1)}%</td>
        </tr>
      `;
    }).join('') + `
      <tr class="row-total">
        <td><strong>Total</strong></td>
        <td class="num"><strong>${expenses.length}</strong></td>
        <td class="num"><strong>${fmtBRL(total)}</strong></td>
        <td class="num"><strong>100%</strong></td>
      </tr>
    `;
  }

  function renderConsolidatedReport(t) {
    const rows = [
      ['Saldo anterior (ano anterior)', t.saldo_anterior || 0],
      ['Soprano', t.soprano],
      ['Contralto', t.contralto],
      ['Tenor', t.tenor],
      ['Baixo', t.baixo],
      ['Contribuição', t.contribuicao],
      ['Lanches', t.lanches],
      ['TOTAL DE ENTRADAS (ANO)', t.entradas, true],
      ['TOTAL DE SAÍDAS (ANO)', t.saidas, true, 'out'],
      ['SALDO DO ANO', t.saldo, true, 'balance'],
      ['SALDO ACUMULADO', (t.saldo_acumulado != null ? t.saldo_acumulado : t.saldo), true, 'balance'],
    ];
    $('consolidatedReportBody').innerHTML = rows.map(([label, val, bold, kind]) => {
      const style = kind === 'out' ? 'color:#A44A43;' : (kind === 'balance' ? 'color:#1F5C4E;' : '');
      const weight = bold ? 'font-weight:700;' : '';
      return `
        <tr>
          <td style="${weight}${style}">${escapeHtml(label)}</td>
          <td class="num" style="${weight}${style}">${fmtBRL(val)}</td>
        </tr>
      `;
    }).join('');
  }

  function renderReportTable(summary) {
    $('reportYearLabel').textContent = summary.year;
    const carryover = Number(summary.carryover || 0);
    const tbody = $('reportBody');
    let carryoverRow = '';
    if (carryover !== 0) {
      const cls = carryover > 0 ? 'positive' : 'negative';
      carryoverRow = `
        <tr>
          <td><strong>Saldo anterior</strong></td>
          <td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td>
          <td class="num">—</td><td class="num">—</td>
          <td class="num ${cls}">${fmtBRL(carryover)}</td>
          <td class="num ${cls}">${fmtBRL(carryover)}</td>
        </tr>`;
    }
    tbody.innerHTML = carryoverRow + summary.months.map(row => {
      const saldoClass = row.saldo > 0 ? 'positive' : (row.saldo < 0 ? 'negative' : '');
      const acumClass = row.saldo_acumulado > 0 ? 'positive' : (row.saldo_acumulado < 0 ? 'negative' : '');
      return `
        <tr>
          <td><strong>${row.month_name}</strong></td>
          <td class="num">${fmtMoneyCell(row.soprano)}</td>
          <td class="num">${fmtMoneyCell(row.contralto)}</td>
          <td class="num">${fmtMoneyCell(row.tenor)}</td>
          <td class="num">${fmtMoneyCell(row.baixo)}</td>
          <td class="num">${fmtMoneyCell(row.contribuicao)}</td>
          <td class="num">${fmtMoneyCell(row.lanches)}</td>
          <td class="num col-entradas">${fmtMoneyCell(row.entradas)}</td>
          <td class="num col-saidas">${fmtMoneyCell(row.saidas)}</td>
          <td class="num col-saldo ${saldoClass}">${fmtBRL(row.saldo)}</td>
          <td class="num col-acum ${acumClass}">${fmtBRL(row.saldo_acumulado)}</td>
        </tr>
      `;
    }).join('');

    const t = summary.totals;
    const saldoAcumTotal = (t.saldo_acumulado != null) ? t.saldo_acumulado : t.saldo;
    $('reportFoot').innerHTML = `
      <tr>
        <td class="foot-label">Total anual</td>
        <td class="num">${fmtBRL(t.soprano)}</td>
        <td class="num">${fmtBRL(t.contralto)}</td>
        <td class="num">${fmtBRL(t.tenor)}</td>
        <td class="num">${fmtBRL(t.baixo)}</td>
        <td class="num">${fmtBRL(t.contribuicao)}</td>
        <td class="num">${fmtBRL(t.lanches)}</td>
        <td class="num col-entradas">${fmtBRL(t.entradas)}</td>
        <td class="num col-saidas">${fmtBRL(t.saidas)}</td>
        <td class="num col-saldo">${fmtBRL(t.saldo)}</td>
        <td class="num col-acum">${fmtBRL(saldoAcumTotal)}</td>
      </tr>
    `;
  }

  function exportCsvReport() {
    api(`/api/summary?year=${state.year}`).then(summary => {
      const rows = [
        ['Relatório Controle de Caixa - Vocal Acorde Solene Paratibe II'],
        ['Ano', summary.year],
        ['Saldo anterior', summary.carryover || 0],
        [],
        ['Mês','Soprano','Contralto','Tenor','Baixo','Contribuição','Lanches','Entradas','Saídas','Saldo','Saldo Acumulado']
      ];
      if ((summary.carryover || 0) !== 0) {
        rows.push(['SALDO ANTERIOR', '', '', '', '', '', '', '', '', summary.carryover || 0, summary.carryover || 0]);
      }
      summary.months.forEach(m => {
        rows.push([m.month_name, m.soprano, m.contralto, m.tenor, m.baixo, m.contribuicao, m.lanches, m.entradas, m.saidas, m.saldo, m.saldo_acumulado]);
      });
      const t = summary.totals;
      const saldoAcumTotal = (t.saldo_acumulado != null) ? t.saldo_acumulado : t.saldo;
      rows.push(['TOTAL', t.soprano, t.contralto, t.tenor, t.baixo, t.contribuicao, t.lanches, t.entradas, t.saidas, t.saldo, saldoAcumTotal]);
      const csv = rows.map(r => r.map(v => {
        const s = String(v ?? '');
        return /[;"\n,]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(';')).join('\n');
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `relatorio-caixa-vocal-${summary.year}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast('Relatório CSV exportado.', 'success');
    }).catch(err => toast('Erro ao exportar: ' + err.message, 'error'));
  }

  function printReport() {
    // ensure dashboard is visible for print
    const prev = state.tab;
    if (prev !== 'dashboard') {
      showTab('dashboard');
      setTimeout(() => { window.print(); }, 400);
    } else {
      window.print();
    }
  }

  // ---------- Init ----------
  function bindEvents() {
    qsa('.tab').forEach(btn => {
      btn.addEventListener('click', () => showTab(btn.dataset.tab));
    });

    $('yearSelect').addEventListener('change', (e) => {
      state.year = parseInt(e.target.value, 10) || 2026;
      // reload current tab
      showTab(state.tab);
    });

    $('btnAddMember').addEventListener('click', addMember);
    $('btnAddPerson').addEventListener('click', addPerson);
    $('expenseForm').addEventListener('submit', onSubmitExpense);
    $('btnCancelEdit').addEventListener('click', cancelEditExpense);
    const btnExport = $('btnExportCsv');
    if (btnExport) btnExport.addEventListener('click', exportCsvReport);
    const btnPrint = $('btnPrintReport');
    if (btnPrint) btnPrint.addEventListener('click', printReport);
  }

  function populateYears() {
    const sel = $('yearSelect');
    const start = 2026;
    const end = Math.max(new Date().getFullYear() + 5, 2036);
    const current = 2026; // ano padrão dos dados importados
    let html = '';
    for (let y = start; y <= end; y++) {
      html += `<option value="${y}" ${y === current ? 'selected' : ''}>${y}</option>`;
    }
    sel.innerHTML = html;
    sel.value = String(current);
    state.year = current;
  }

  function init() {
    bindEvents();
    $('expDate').value = todayISO();
    populateYears();
    showTab('resumo');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();

