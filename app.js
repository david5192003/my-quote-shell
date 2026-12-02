(() => {
  const CATALOG_KEY = 'om_mobile_catalog_v2';
  const DRAFT_KEY = 'om_mobile_draft_v2';
  const HISTORY_KEY = 'om_mobile_history_v2';
  const CLOUD_URL_KEY = 'om_mobile_cloud_url_v2';

  let catalog = { items: [], packages: [], trainingPresets: [], quotePrefix: 'QU-', updatedAt: null };
  let orderedGroups = [];
  let onlySelected = false;
  let searchQuery = '';
  let currentExportRecord = null;
  let currentView = 'viewQuote';

  let draft = createEmptyDraft();
  let historyRecords = [];

  const $ = (id) => document.getElementById(id);

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function defaultQuoteNo() {
    const d = new Date();
    const prefix = (catalog && catalog.quotePrefix) ? catalog.quotePrefix : 'QU-';
    return `${prefix}${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-1`;
  }

  function createEmptyDraft() {
    return {
      editingId: null,
      client: {
        clientName: '',
        contactName: '',
        gender: '先生',
        quoteNo: defaultQuoteNo(),
        date: todayIso(),
        clientTel: '',
        customerEmail: '',
        clientAdd: '',
        quoteName: '',
        memo: ''
      },
      // selections[code] = [{ state: 'NO'|'KEEP'|'YES', enabled: bool, brand, model, ctrl }, ...]
      selections: {},
      customItems: []
    };
  }

  function formatMoney(n) {
    return 'NT$' + Math.round(Number(n || 0)).toLocaleString('zh-TW');
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  function rebuildGroups() {
    const groups = [];
    const seen = new Map();
    for (const item of (catalog.items || [])) {
      const gName = item.category || '其他項目';
      if (!seen.has(gName)) {
        const g = { name: gName, id: 'grp_' + groups.length, section: item.section || 'software', items: [] };
        seen.set(gName, g);
        groups.push(g);
      }
      seen.get(gName).items.push(item);
    }
    orderedGroups = groups;
  }

  function hasCatalogLoaded() {
    return Array.isArray(catalog.items) && catalog.items.length > 0;
  }

  function getUnitState(unit, item) {
    if (unit && (unit.state === 'YES' || unit.state === 'KEEP' || unit.state === 'NO')) {
      return unit.state;
    }
    if (unit && unit.enabled) {
      return (item && item.onValue === 'KEEP') ? 'KEEP' : 'YES';
    }
    return 'NO';
  }

  function setUnitState(unit, st) {
    const norm = (st === 'YES' || st === 'KEEP') ? st : 'NO';
    unit.state = norm;
    unit.enabled = (norm !== 'NO');
  }

  function saveCatalogStorage() {
    try { localStorage.setItem(CATALOG_KEY, JSON.stringify(catalog)); } catch (_) {}
  }

  function saveDraftStorage() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch (_) {}
  }

  function saveHistoryStorage() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(historyRecords)); } catch (_) {}
    updateHistoryBadge();
  }

  function loadStorage() {
    try {
      const rawC = localStorage.getItem(CATALOG_KEY);
      if (rawC) {
        const parsedC = JSON.parse(rawC);
        if (parsedC && Array.isArray(parsedC.items)) {
          catalog = Object.assign({ items: [], packages: [], trainingPresets: [], quotePrefix: 'QU-', updatedAt: null }, parsedC);
          rebuildGroups();
        }
      }
    } catch (_) {}

    try {
      const rawD = localStorage.getItem(DRAFT_KEY);
      if (rawD) {
        const parsed = JSON.parse(rawD);
        if (parsed && typeof parsed === 'object') {
          draft = Object.assign(createEmptyDraft(), parsed);
          draft.client = Object.assign(createEmptyDraft().client, parsed.client || {});
          draft.selections = parsed.selections || {};
          draft.customItems = Array.isArray(parsed.customItems) ? parsed.customItems : [];
        }
      }
    } catch (_) {}

    try {
      const rawH = localStorage.getItem(HISTORY_KEY);
      if (rawH) {
        const parsedH = JSON.parse(rawH);
        if (Array.isArray(parsedH)) historyRecords = parsedH;
      }
    } catch (_) {}
  }

  function handleCatalogFileImport(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        let text = String(reader.result || '');
        if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        const obj = JSON.parse(text);
        if (!obj || !Array.isArray(obj.items) || obj.items.length === 0) {
          throw new Error('檔案中找不到有效的商品項目清單（items）');
        }
        const normalizedItems = obj.items
          .filter((it) => it && it.code && it.name)
          .map((it) => ({
            code: String(it.code).trim(),
            name: String(it.name).trim(),
            onValue: String(it.onValue || 'YES').toUpperCase() === 'KEEP' ? 'KEEP' : 'YES',
            triState: Boolean(it.triState),
            category: String(it.category || '選配項目').trim(),
            section: String(it.section || 'software').toLowerCase() === 'service' ? 'service' : 'software',
            listPrice: Number(it.listPrice || it.subTotal || 0),
            qty: String(it.qty || '1'),
            subTotal: Number(it.subTotal ?? it.listPrice ?? 0),
            hasEquip: Boolean(it.hasEquip)
          }));

        const normalizedPkgs = Array.isArray(obj.packages) ? obj.packages.map((p, idx) => ({
          id: p.id || ('pkg_' + idx),
          name: String(p.name || '未命名套餐'),
          mode: p.mode === 'add' ? 'add' : 'replace',
          modeLabel: p.modeLabel || (p.mode === 'add' ? '疊加勾選' : '清空重套'),
          color: p.color || ['#D97706', '#6D28D9', '#0F766E', '#0369A1'][idx % 4],
          codes: Array.isArray(p.codes) ? p.codes.map((c) => String(c).trim()).filter(Boolean) : []
        })) : [];

        const normalizedTrainPresets = Array.isArray(obj.trainingPresets) ? obj.trainingPresets : [];

        catalog = {
          items: normalizedItems,
          packages: normalizedPkgs,
          trainingPresets: normalizedTrainPresets,
          quotePrefix: obj.quotePrefix || 'QU-',
          updatedAt: obj.exportedAt || new Date().toISOString()
        };
        rebuildGroups();
        saveCatalogStorage();

        if (!draft.editingId && !draft.client.clientName && (!draft.client.quoteNo || draft.client.quoteNo.startsWith('QU-'))) {
          draft.client.quoteNo = defaultQuoteNo();
          saveDraftStorage();
        }

        renderShellState();
        renderPackages();
        renderJumpBar();
        syncClientForm();
        renderCustomItems();
        renderStreamAndSummary();
        renderCatalogStatus();
        switchView('viewQuote');
        showToast(`✅ 已載入 ${normalizedItems.length} 項商品與 ${normalizedPkgs.length} 組快捷套餐！`);
      } catch (err) {
        showToast('價目檔格式不符：' + err.message);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function renderCatalogStatus() {
    const box = $('catalogStatusBox');
    if (!hasCatalogLoaded()) {
      box.className = 'catalog-status-box empty';
      box.textContent = '⚠️ 目前尚未載入價目表（空殼狀態，無任何公司商品與價格）';
    } else {
      const dt = catalog.updatedAt ? new Date(catalog.updatedAt).toLocaleString('zh-TW') : '剛剛';
      box.className = 'catalog-status-box';
      box.textContent = `✅ 已載入本機價目表：${catalog.items.length} 項商品 · ${catalog.packages.length} 組快捷套餐（更新於 ${dt}）`;
    }
  }

  function renderShellState() {
    const loaded = hasCatalogLoaded();
    $('emptyShellCard').hidden = loaded;
    $('quoteWorkspace').hidden = !loaded;
    const showFloat = loaded && currentView === 'viewQuote';
    $('priceFloatBar').hidden = !showFloat;
    document.body.classList.toggle('no-float', !showFloat);
  }

  function ensureUnits(code) {
    if (!Array.isArray(draft.selections[code]) || draft.selections[code].length === 0) {
      draft.selections[code] = [{ state: 'NO', enabled: false, brand: '', model: '', ctrl: '' }];
    }
    return draft.selections[code];
  }

  function findItemByCode(codeUpper) {
    return (catalog.items || []).find((it) => it.code.toUpperCase() === codeUpper);
  }

  function getActiveUnits(item) {
    const arr = draft.selections[item.code];
    return Array.isArray(arr) ? arr.filter((u) => getUnitState(u, item) !== 'NO') : [];
  }

  function resetAllToNo(silent) {
    for (const item of catalog.items) {
      const arr = ensureUnits(item.code);
      arr.forEach((u) => setUnitState(u, 'NO'));
    }
    saveDraftStorage();
    renderStreamAndSummary();
    if (!silent) showToast('已全部重設為 NO（已填寫的機台資料仍為您保留）');
  }

  function applyPackage(pkg) {
    if (pkg.mode === 'replace') {
      for (const item of catalog.items) {
        const arr = ensureUnits(item.code);
        arr.forEach((u) => setUnitState(u, 'NO'));
      }
    }
    // 支援 "code" 或 "code:KEEP" / "code:YES"
    const ruleMap = new Map();
    for (const raw of (pkg.codes || [])) {
      const parts = String(raw).split(':');
      const codeUp = parts[0].trim().toUpperCase();
      const explicit = parts.length > 1 ? parts[1].trim().toUpperCase() : '';
      if (codeUp) ruleMap.set(codeUp, explicit);
    }

    let hit = 0;
    for (const item of catalog.items) {
      const u = item.code.toUpperCase();
      if (ruleMap.has(u)) {
        const exp = ruleMap.get(u);
        const targetSt = (exp === 'YES' || exp === 'KEEP') ? exp : item.onValue;
        const arr = ensureUnits(item.code);
        setUnitState(arr[0], targetSt);
        hit++;
      }
    }
    saveDraftStorage();
    renderStreamAndSummary();
    showToast(`已套用【${pkg.name}】（共設定 ${hit} 項）`);
  }

  // 通用規則引擎：由私密價目檔的 trainingPresets 驅動，公開程式碼零代號外洩
  function applyTrainingPreset(preset) {
    const applyStateByCode = (rawCode, st) => {
      const it = findItemByCode(String(rawCode || '').trim().toUpperCase());
      if (!it) return;
      const arr = ensureUnits(it.code);
      setUnitState(arr[0], st);
    };

    for (const c of (preset.setKeep || [])) applyStateByCode(c, 'KEEP');
    for (const c of (preset.setYes || [])) applyStateByCode(c, 'YES');

    if (preset.condCode) {
      const reqList = Array.isArray(preset.condRequireAny) ? preset.condRequireAny : [];
      const matched = reqList.some((rc) => {
        const reqItem = findItemByCode(String(rc).trim().toUpperCase());
        if (!reqItem) return false;
        const units = ensureUnits(reqItem.code);
        return units.some((u) => getUnitState(u, reqItem) === 'YES');
      });
      applyStateByCode(preset.condCode, matched ? 'YES' : 'KEEP');
    }

    saveDraftStorage();
    renderStreamAndSummary();
    showToast(`已切換【${preset.name}】`);
  }

  function computeTotals(targetDraft) {
    let sw = 0, srv = 0, custom = 0, count = 0;
    const picked = [];

    for (const item of catalog.items) {
      const arr = targetDraft.selections[item.code];
      if (!Array.isArray(arr)) continue;
      arr.forEach((u) => {
        const st = getUnitState(u, item);
        if (st !== 'NO') {
          count++;
          const billPrice = (st === 'YES' && item.subTotal > 0) ? item.subTotal : 0;
          picked.push({
            code: item.code,
            name: item.name,
            status: st,
            section: item.section,
            subTotal: billPrice,
            listPrice: item.subTotal,
            hasEquip: item.hasEquip,
            brand: (u.brand || '').trim(),
            model: (u.model || '').trim(),
            ctrl: (u.ctrl || '').trim()
          });
          if (billPrice > 0) {
            if (item.section === 'service') srv += billPrice;
            else sw += billPrice;
          }
        }
      });
    }

    for (const ci of (targetDraft.customItems || [])) {
      const p = Number(ci.price || 0);
      if ((ci.name || '').trim() !== '' || p !== 0) custom += p;
    }

    const grand = sw + srv + custom;
    return { sw, srv, custom, grand, taxIncluded: Math.round(grand * 1.05), count, picked };
  }

  function renderPackages() {
    const grid = $('packageGrid');
    grid.innerHTML = '';
    for (const pkg of (catalog.packages || [])) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pkg-btn';
      btn.style.background = pkg.color;
      btn.innerHTML = `<span class="pkg-title">${escapeHtml(pkg.name)}</span><span class="pkg-sub">（${escapeHtml(pkg.modeLabel)}）</span>`;
      btn.addEventListener('click', () => applyPackage(pkg));
      grid.appendChild(btn);
    }
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'pkg-btn';
    resetBtn.style.background = '#217346';
    resetBtn.innerHTML = `<span class="pkg-title">全部重設為 NO</span><span class="pkg-sub">（保留機台資料）</span>`;
    resetBtn.addEventListener('click', () => resetAllToNo(false));
    grid.appendChild(resetBtn);
  }

  function renderJumpBar() {
    const bar = $('jumpBar');
    bar.innerHTML = '';
    for (const g of orderedGroups) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'jump-pill';
      btn.textContent = g.name;
      btn.addEventListener('click', () => {
        const el = document.getElementById(g.id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      bar.appendChild(btn);
    }
  }

  function syncClientForm() {
    $('fClientName').value = draft.client.clientName || '';
    $('fContactName').value = draft.client.contactName || '';
    $('fQuoteNo').value = draft.client.quoteNo || '';
    $('fDate').value = draft.client.date || todayIso();
    $('fClientTel').value = draft.client.clientTel || '';
    $('fCustomerEmail').value = draft.client.customerEmail || '';
    $('fClientAdd').value = draft.client.clientAdd || '';
    $('fQuoteName').value = draft.client.quoteName || '';
    $('fMemo').value = draft.client.memo || '';

    document.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.gender === (draft.client.gender || '先生'));
    });

    const banner = $('editingBanner');
    if (draft.editingId) {
      banner.hidden = false;
      $('editingBannerText').textContent = `正在修改紀錄：${draft.client.clientName || draft.client.quoteNo || '未命名客戶'}`;
    } else {
      banner.hidden = true;
    }
  }

  function renderStreamList() {
    const wrap = $('streamList');
    wrap.innerHTML = '';
    if (!hasCatalogLoaded()) return;

    const q = searchQuery.trim().toLowerCase();
    let totalRendered = 0;

    for (const grp of orderedGroups) {
      const visibleItems = grp.items.filter((item) => {
        const activeCnt = getActiveUnits(item).length;
        if (onlySelected && activeCnt === 0) return false;
        if (q) {
          const hay = `${item.name} ${item.code} ${item.category}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (visibleItems.length === 0) continue;
      totalRendered += visibleItems.length;

      let grpSelected = 0;
      for (const it of grp.items) grpSelected += getActiveUnits(it).length;

      const block = document.createElement('section');
      block.className = 'group-block';
      block.id = grp.id;

      const head = document.createElement('div');
      head.className = 'group-header';
      head.innerHTML = `
        <span class="group-title">${escapeHtml(grp.name)}</span>
        <span class="group-count">${grpSelected > 0 ? `已選 ${grpSelected} 項` : `共 ${grp.items.length} 項`}</span>
      `;
      block.appendChild(head);

      // 若為服務分組且價目檔提供教育訓練快速切換鈕，顯示 4 顆快捷切換鈕
      if (grp.section === 'service' && Array.isArray(catalog.trainingPresets) && catalog.trainingPresets.length > 0 && !q) {
        const bar = document.createElement('div');
        bar.className = 'train-preset-bar';
        bar.innerHTML = `<div class="train-preset-label">🎓 一鍵切換計價方案（YES＝計價、KEEP＝留表比價不計價、NO＝移除）</div>`;
        const pGrid = document.createElement('div');
        pGrid.className = 'train-preset-grid';
        for (const tp of catalog.trainingPresets) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'train-preset-btn';
          b.style.background = tp.color || '#0F3D5E';
          b.innerHTML = `${escapeHtml(tp.name)}<span class="train-preset-sub">${escapeHtml(tp.desc || '')}</span>`;
          b.addEventListener('click', () => applyTrainingPreset(tp));
          pGrid.appendChild(b);
        }
        bar.appendChild(pGrid);
        block.appendChild(bar);
      }

      const itemsContainer = document.createElement('div');
      itemsContainer.className = 'group-items';

      for (const item of visibleItems) {
        const units = ensureUnits(item.code);
        const firstState = getUnitState(units[0], item);
        const activeUnits = units.filter((u) => getUnitState(u, item) !== 'NO');
        const isYes = units.some((u) => getUnitState(u, item) === 'YES');
        const isKeep = !isYes && units.some((u) => getUnitState(u, item) === 'KEEP');
        const isOn = isYes || isKeep;

        const row = document.createElement('div');
        row.className = 'item-row' + (isYes ? ' on-yes' : (isKeep ? ' on-keep' : ''));

        if (item.triState) {
          // 三態項目（NO / KEEP / YES）
          const main = document.createElement('div');
          main.className = 'item-main';
          main.style.cursor = 'default';

          const priceHtml = item.subTotal > 0
            ? (firstState === 'YES'
              ? `<strong style="color:#DC2626;">計價 ${formatMoney(item.subTotal)}</strong>`
              : `<span class="muted">牌價 ${formatMoney(item.subTotal)}${firstState === 'KEEP' ? '（保留不計價）' : ''}</span>`)
            : `<span class="muted">${firstState === 'NO' ? '移除標題' : '標題列'}</span>`;

          main.innerHTML = `
            <div class="item-info">
              <div class="item-name">${escapeHtml(item.name)}</div>
              <div class="item-sub">${priceHtml}</div>
            </div>
          `;

          const seg = document.createElement('div');
          seg.className = 'tri-seg';
          for (const opt of ['NO', 'KEEP', 'YES']) {
            const tb = document.createElement('button');
            tb.type = 'button';
            tb.className = 'tri-btn' + (firstState === opt ? (' active-' + opt.toLowerCase()) : '');
            tb.textContent = opt;
            tb.addEventListener('click', () => {
              setUnitState(units[0], opt);
              saveDraftStorage();
              renderStreamAndSummary();
            });
            seg.appendChild(tb);
          }
          main.appendChild(seg);
          row.appendChild(main);
        } else {
          // 一般軟體項目（NO / YES 或 NO / KEEP，支援多台與機台輸入）
          const main = document.createElement('div');
          main.className = 'item-main';

          const priceLabel = item.subTotal > 0
            ? `${formatMoney(item.subTotal)}${activeUnits.length > 1 ? ` ×${activeUnits.length}` : ''}`
            : (item.listPrice > 0 ? `參考 ${formatMoney(item.listPrice)}` : '標準項目');

          main.innerHTML = `
            <div class="chk-box">${isOn ? '✓' : ''}</div>
            <div class="item-info">
              <div class="item-name">${escapeHtml(item.name)}</div>
              <div class="item-sub">
                ${isOn ? `<span class="badge-state ${isKeep ? 'badge-keep' : 'badge-yes'}">${isKeep ? 'KEEP' : 'YES'}${activeUnits.length > 1 ? ` ×${activeUnits.length}台` : ''}</span>` : ''}
                ${item.hasEquip ? `<span class="badge-equip">可填廠牌／型號／控制器</span>` : ''}
              </div>
            </div>
            <div class="item-price">${priceLabel}</div>
          `;

          main.addEventListener('click', () => {
            if (isOn) units.forEach((u) => setUnitState(u, 'NO'));
            else setUnitState(units[0], item.onValue);
            saveDraftStorage();
            renderStreamAndSummary();
          });

          row.appendChild(main);

          if (isYes && item.onValue === 'YES') {
            const panel = document.createElement('div');
            panel.className = 'units-panel';

            units.forEach((u, idx) => {
              if (getUnitState(u, item) === 'NO' && units.length > 1) return;
              const uCard = document.createElement('div');
              uCard.className = 'unit-card' + (item.hasEquip ? '' : ' simple-unit');

              const uHead = document.createElement('div');
              uHead.className = 'unit-head';
              const titleStr = item.hasEquip ? `第 ${idx + 1} 台設備資訊` : `第 ${idx + 1} 筆（獨立計價列）`;
              uHead.innerHTML = `<span>${titleStr}</span>`;

              if (units.length > 1) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn-del-unit';
                delBtn.textContent = '移除這台';
                delBtn.addEventListener('click', (e) => {
                  e.stopPropagation();
                  units.splice(idx, 1);
                  if (units.length === 0) units.push({ state: 'NO', enabled: false, brand: '', model: '', ctrl: '' });
                  saveDraftStorage();
                  renderStreamAndSummary();
                });
                uHead.appendChild(delBtn);
              }
              uCard.appendChild(uHead);

              if (item.hasEquip || units.length > 1) {
                const eqGrid = document.createElement('div');
                eqGrid.className = 'equip-grid';
                for (const [k, ph] of [['brand', '設備廠牌'], ['model', '機台型號'], ['ctrl', '控制器']]) {
                  const inp = document.createElement('input');
                  inp.type = 'text';
                  inp.placeholder = ph;
                  inp.value = u[k] || '';
                  inp.addEventListener('click', (e) => e.stopPropagation());
                  inp.addEventListener('input', (e) => {
                    u[k] = e.target.value;
                    saveDraftStorage();
                    renderSummaryOnly();
                  });
                  eqGrid.appendChild(inp);
                }
                uCard.appendChild(eqGrid);
              }

              panel.appendChild(uCard);
            });

            const addUnitBtn = document.createElement('button');
            addUnitBtn.type = 'button';
            addUnitBtn.className = 'btn-add-unit';
            addUnitBtn.textContent = item.hasEquip
              ? '＋ 再加一台（不同廠牌／型號／控制器）'
              : '＋ 再加一筆相同項目（獨立列）';
            addUnitBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              units.push({ state: 'YES', enabled: true, brand: '', model: '', ctrl: '' });
              saveDraftStorage();
              renderStreamAndSummary();
              showToast(`已新增第 ${units.filter((x) => getUnitState(x, item) === 'YES').length} 台`);
            });
            panel.appendChild(addUnitBtn);
            row.appendChild(panel);
          }
        }

        itemsContainer.appendChild(row);
      }

      block.appendChild(itemsContainer);
      wrap.appendChild(block);
    }

    if (totalRendered === 0) {
      wrap.innerHTML = `<div class="empty-state">找不到符合條件的項目，請清除搜尋條件。</div>`;
    }
  }

  function renderCustomItems() {
    const wrap = $('customItemsWrap');
    wrap.innerHTML = '';
    if (draft.customItems.length === 0) {
      wrap.innerHTML = `<div class="muted small">目前無自訂補充項目。</div>`;
      return;
    }
    draft.customItems.forEach((ci, idx) => {
      const row = document.createElement('div');
      row.className = 'custom-row';

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.placeholder = '補充項目名稱';
      nameInp.value = ci.name || '';
      nameInp.addEventListener('input', (e) => { ci.name = e.target.value; saveDraftStorage(); renderSummaryOnly(); });

      const priceInp = document.createElement('input');
      priceInp.type = 'number';
      priceInp.placeholder = '金額';
      priceInp.value = ci.price === 0 ? '' : ci.price;
      priceInp.addEventListener('input', (e) => { ci.price = Number(e.target.value || 0); saveDraftStorage(); renderSummaryOnly(); });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-x';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => {
        draft.customItems.splice(idx, 1);
        saveDraftStorage();
        renderCustomItems();
        renderSummaryOnly();
      });

      row.appendChild(nameInp);
      row.appendChild(priceInp);
      row.appendChild(delBtn);
      wrap.appendChild(row);
    });
  }

  function renderSummaryOnly() {
    const t = computeTotals(draft);
    $('summaryItemCount').textContent = `已選 ${t.count} 項`;
    $('sumSoftware').textContent = formatMoney(t.sw);
    $('sumService').textContent = formatMoney(t.srv);
    $('rowCustomTotal').hidden = t.custom === 0;
    $('sumCustom').textContent = formatMoney(t.custom);
    $('sumGrand').textContent = formatMoney(t.grand);
    $('sumTax').textContent = formatMoney(t.taxIncluded);

    $('floatMeta').textContent = `已選 ${t.count} 項 · 含稅 ${formatMoney(t.taxIncluded)}`;
    $('floatTotal').textContent = formatMoney(t.grand);

    const prev = $('selectedPreviewList');
    if (t.picked.length === 0 && draft.customItems.length === 0) {
      prev.innerHTML = `<span class="muted">尚未勾選任何項目，請往上滑動或點快捷套餐開始選擇。</span>`;
    } else {
      const lines = [];
      let no = 1;
      for (const p of t.picked) {
        const eq = (p.brand || p.model || p.ctrl)
          ? `<div class="prev-eq">└ 廠牌：${escapeHtml(p.brand || '-')} / 型號：${escapeHtml(p.model || '-')} / 控制器：${escapeHtml(p.ctrl || '-')}</div>`
          : '';
        const pTxt = p.subTotal > 0
          ? ` — <strong>${formatMoney(p.subTotal)}</strong>`
          : ` <span class="muted">(${p.status === 'KEEP' ? 'KEEP 保留不計價' : p.status})</span>`;
        lines.push(`<div class="prev-line">${no++}. ${escapeHtml(p.name)}${pTxt}${eq}</div>`);
      }
      for (const ci of draft.customItems) {
        if ((ci.name || '').trim() || Number(ci.price || 0) !== 0) {
          lines.push(`<div class="prev-line">[自訂] ${escapeHtml(ci.name || '未命名項目')} — <strong>${formatMoney(ci.price)}</strong></div>`);
        }
      }
      prev.innerHTML = lines.join('');
    }
  }

  function renderStreamAndSummary() {
    renderStreamList();
    renderSummaryOnly();
  }

  function buildRecordFromDraft(existingId) {
    const t = computeTotals(draft);
    return {
      id: existingId || ('rec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
      updatedAt: new Date().toISOString(),
      syncedAt: null,
      client: Object.assign({}, draft.client),
      picked: t.picked,
      customItems: (draft.customItems || []).filter((c) => (c.name || '').trim() || Number(c.price || 0) !== 0),
      totals: { sw: t.sw, srv: t.srv, custom: t.custom, grand: t.grand, taxIncluded: t.taxIncluded, count: t.count }
    };
  }

  function buildLineSummary(rec) {
    const c = rec.client;
    const contact = c.contactName ? `${c.contactName} ${c.gender || '先生'}` : '';
    const lines = [
      `【報價試算清單】`,
      `客戶公司：${c.clientName || '（未填）'}`,
      contact ? `聯絡人：${contact}` : '',
      `報價單號：${c.quoteNo || ''}　日期：${(c.date || '').replace(/-/g, '/')}`,
      c.memo ? `備忘：${c.memo}` : '',
      `--------------------`
    ].filter(Boolean);

    let idx = 1;
    for (const p of rec.picked) {
      const money = p.subTotal > 0 ? ` (${formatMoney(p.subTotal)})` : ` [${p.status}]`;
      lines.push(`${idx++}. ${p.name}${money}`);
      if (p.brand || p.model || p.ctrl) {
        lines.push(`   ↳ 廠牌:${p.brand || '-'} | 型號:${p.model || '-'} | 控制器:${p.ctrl || '-'}`);
      }
    }
    for (const ci of (rec.customItems || [])) {
      lines.push(`+ ${ci.name || '補充項目'} (${formatMoney(ci.price)})`);
    }
    lines.push(`--------------------`);
    lines.push(`軟體小計（未稅）：${formatMoney(rec.totals.sw)}`);
    if (rec.totals.srv > 0) lines.push(`服務小計（未稅）：${formatMoney(rec.totals.srv)}`);
    if (rec.totals.custom !== 0) lines.push(`補充項目小計：${formatMoney(rec.totals.custom)}`);
    lines.push(`總價（未稅）：${formatMoney(rec.totals.grand)}`);
    lines.push(`含稅參考價（5%）：${formatMoney(rec.totals.taxIncluded)}`);
    return lines.join('\n');
  }

  function buildExcelImportCode(rec) {
    const clean = (s) => String(s || '').replace(/[\r\n|]+/g, ' ').trim();
    const c = rec.client;
    const lines = [
      'OM_QUOTE_V1',
      `CLIENT_NAME|${clean(c.clientName)}`,
      `CONTACT_NAME|${clean(c.contactName)}`,
      `CONTACT_GENDER|${clean(c.gender || '先生')}`,
      `CLIENT_TEL|${clean(c.clientTel)}`,
      `CUSTOMER_EMAIL|${clean(c.customerEmail)}`,
      `CLIENT_ADD|${clean(c.clientAdd)}`,
      `QUOTE_NO|${clean(c.quoteNo)}`,
      `QUOTE_NAME|${clean(c.quoteName)}`,
      `DATE|${clean((c.date || '').replace(/-/g, '/'))}`,
      `MEMO|${clean(c.memo)}`
    ];
    for (const p of rec.picked) {
      lines.push(`ITEM|${clean(p.code)}|${clean(p.status)}|${clean(p.brand)}|${clean(p.model)}|${clean(p.ctrl)}`);
    }
    for (const ci of (rec.customItems || [])) {
      lines.push(`CUSTOM|${clean(ci.name)}|${Number(ci.price || 0)}`);
    }
    return lines.join('\r\n');
  }

  function openExportModal(rec) {
    currentExportRecord = rec;
    $('exportCodePreview').value = buildExcelImportCode(rec);
    $('exportModal').hidden = false;
  }

  function saveCurrentDraftAsRecord() {
    const t = computeTotals(draft);
    if (t.count === 0 && draft.customItems.length === 0) {
      showToast('請至少勾選一個項目再儲存');
      return null;
    }

    const rec = buildRecordFromDraft(draft.editingId);
    const existIdx = historyRecords.findIndex((r) => r.id === rec.id);
    if (existIdx >= 0) {
      historyRecords[existIdx] = rec;
      showToast(`已更新【${rec.client.clientName || rec.client.quoteNo}】的報價紀錄`);
    } else {
      historyRecords.unshift(rec);
      draft.editingId = rec.id;
      showToast(`已儲存【${rec.client.clientName || rec.client.quoteNo}】到客戶紀錄`);
    }
    saveDraftStorage();
    saveHistoryStorage();
    syncClientForm();
    renderHistory();

    const cloudUrl = (localStorage.getItem(CLOUD_URL_KEY) || '').trim();
    if (cloudUrl && navigator.onLine) syncRecordToCloud(rec, true);
    return rec;
  }

  function loadRecordIntoDraft(rec, asCopy) {
    const fresh = createEmptyDraft();
    fresh.editingId = asCopy ? null : rec.id;
    fresh.client = Object.assign(fresh.client, rec.client);
    if (asCopy) {
      fresh.client.date = todayIso();
      fresh.client.quoteNo = defaultQuoteNo();
    }
    for (const p of (rec.picked || [])) {
      if (!Array.isArray(fresh.selections[p.code])) fresh.selections[p.code] = [];
      const st = (p.status === 'KEEP' || p.status === 'YES') ? p.status : 'YES';
      fresh.selections[p.code].push({
        state: st,
        enabled: true,
        brand: p.brand || '',
        model: p.model || '',
        ctrl: p.ctrl || ''
      });
    }
    fresh.customItems = (rec.customItems || []).map((c) => ({ name: c.name, price: c.price }));

    draft = fresh;
    saveDraftStorage();
    syncClientForm();
    renderCustomItems();
    renderStreamAndSummary();
    switchView('viewQuote');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(asCopy ? '已複製為新報價單，可修改後另存' : '已載入紀錄，修改完記得按儲存');
  }

  function updateHistoryBadge() {
    const b = $('navHistoryCount');
    if (historyRecords.length > 0) {
      b.textContent = String(historyRecords.length);
      b.hidden = false;
    } else {
      b.hidden = true;
    }
  }

  function renderHistory() {
    const wrap = $('historyList');
    wrap.innerHTML = '';
    const q = ($('historySearch').value || '').trim().toLowerCase();

    const list = historyRecords.filter((rec) => {
      if (!q) return true;
      const hay = [
        rec.client.clientName, rec.client.contactName, rec.client.quoteNo, rec.client.memo,
        ...(rec.picked || []).map((p) => `${p.name} ${p.brand} ${p.model} ${p.ctrl}`)
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });

    if (list.length === 0) {
      wrap.innerHTML = `<div class="empty-state">目前還沒有儲存的客戶報價紀錄。<br/>在「快速報價」選完項目後點「儲存紀錄」就會出現在這裡！</div>`;
      return;
    }

    for (const rec of list) {
      const card = document.createElement('div');
      card.className = 'hist-card';
      const contact = rec.client.contactName ? `${rec.client.contactName} ${rec.client.gender || '先生'}` : '';
      const syncHtml = rec.syncedAt
        ? `<span class="sync-tag synced">☁️ 已同步雲端</span>`
        : `<span class="sync-tag local">📱 僅存於本機</span>`;

      const equipLines = (rec.picked || []).map((p) => {
        const eq = (p.brand || p.model || p.ctrl) ? `（${[p.brand, p.model, p.ctrl].filter(Boolean).join(' / ')}）` : '';
        const stTag = p.status === 'KEEP' ? ' [KEEP]' : '';
        return `• ${p.name}${stTag}${eq}`;
      });
      const previewStr = equipLines.slice(0, 6).join('\n') + (equipLines.length > 6 ? `\n…等共 ${equipLines.length} 項` : '');

      card.innerHTML = `
        <div class="hist-top">
          <div class="hist-client">${escapeHtml(rec.client.clientName || '未命名客戶')}</div>
          <div class="hist-total">${formatMoney(rec.totals.grand)}</div>
        </div>
        <div class="hist-meta">
          <span>${escapeHtml(rec.client.quoteNo || '')}</span>
          <span>${escapeHtml((rec.client.date || '').replace(/-/g, '/'))}</span>
          ${contact ? `<span>${escapeHtml(contact)}</span>` : ''}
          <span>含稅 ${formatMoney(rec.totals.taxIncluded)}</span>
          ${syncHtml}
        </div>
        ${rec.client.memo ? `<div class="small muted" style="margin-bottom:6px;">備忘：${escapeHtml(rec.client.memo)}</div>` : ''}
        <div class="hist-items-summary">${escapeHtml(previewStr)}</div>
      `;

      const acts = document.createElement('div');
      acts.className = 'hist-actions';
      const mkBtn = (text, cls, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hist-btn ' + cls;
        b.textContent = text;
        b.addEventListener('click', fn);
        return b;
      };

      acts.appendChild(mkBtn('✏️ 修改', 'primary', () => loadRecordIntoDraft(rec, false)));
      acts.appendChild(mkBtn('📑 複製新版', '', () => loadRecordIntoDraft(rec, true)));
      acts.appendChild(mkBtn('📋 LINE摘要', '', () => copyText(buildLineSummary(rec), '已複製報價摘要，可直接貼到 LINE')));
      acts.appendChild(mkBtn('📤 匯回Excel', 'blue', () => openExportModal(rec)));
      acts.appendChild(mkBtn('☁️ 傳雲端', 'cloud', () => syncRecordToCloud(rec, false)));
      acts.appendChild(mkBtn('🗑️', 'danger', () => {
        if (confirm(`確定要刪除【${rec.client.clientName || rec.client.quoteNo}】這筆紀錄嗎？`)) {
          historyRecords = historyRecords.filter((r) => r.id !== rec.id);
          if (draft.editingId === rec.id) { draft.editingId = null; saveDraftStorage(); syncClientForm(); }
          saveHistoryStorage();
          renderHistory();
          showToast('已刪除該筆紀錄');
        }
      }));

      card.appendChild(acts);
      wrap.appendChild(card);
    }
  }

  async function syncRecordToCloud(rec, silent) {
    const url = (localStorage.getItem(CLOUD_URL_KEY) || '').trim();
    if (!url) {
      if (!silent) { showToast('請先在「價目與設定」貼上 Google 雲端同步網址'); switchView('viewSettings'); }
      return false;
    }
    if (!navigator.onLine) {
      if (!silent) showToast('目前離線中，紀錄已先存於手機，有網路時再按同步即可');
      return false;
    }
    try {
      await fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'save_quote',
          id: rec.id,
          updatedAt: rec.updatedAt,
          client: rec.client,
          totals: rec.totals,
          summaryText: buildLineSummary(rec),
          excelImportCode: buildExcelImportCode(rec),
          picked: rec.picked,
          customItems: rec.customItems
        })
      });
      rec.syncedAt = new Date().toISOString();
      saveHistoryStorage();
      renderHistory();
      if (!silent) showToast('☁️ 已傳送到您的 Google 雲端硬碟！');
      return true;
    } catch (_) {
      if (!silent) showToast('雲端傳送失敗，請檢查網路或同步網址');
      return false;
    }
  }

  async function syncAllToCloud() {
    const url = (localStorage.getItem(CLOUD_URL_KEY) || '').trim();
    if (!url) { showToast('請先到「價目與設定」填入 Google 同步網址'); switchView('viewSettings'); return; }
    if (!navigator.onLine) { showToast('目前無網路，等有訊號時再一鍵同步即可'); return; }
    const unsynced = historyRecords.filter((r) => !r.syncedAt);
    const targets = unsynced.length > 0 ? unsynced : historyRecords;
    if (targets.length === 0) { showToast('目前沒有可同步的紀錄'); return; }
    showToast(`正在同步 ${targets.length} 筆紀錄到雲端...`);
    let ok = 0;
    for (const rec of targets) { if (await syncRecordToCloud(rec, true)) ok++; }
    showToast(`☁️ 已完成同步 ${ok} 筆紀錄到 Google 雲端硬碟！`);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast(successMsg); } catch (_) { showToast('複製失敗，請手動全選複製'); }
    ta.remove();
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob(['\uFEFF' + content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function switchView(viewId) {
    currentView = viewId;
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === viewId));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === viewId));
    renderShellState();
    if (viewId === 'viewHistory') renderHistory();
    if (viewId === 'viewSettings') renderCatalogStatus();
  }

  function updateOnlineBadge() {
    const on = navigator.onLine;
    $('netDot').className = 'dot ' + (on ? 'online' : 'offline');
    $('netText').textContent = on ? '已連線 · 離線一樣可用' : '離線模式 · 算價與存紀錄完全正常';
  }

  function bindEvents() {
    window.addEventListener('online', updateOnlineBadge);
    window.addEventListener('offline', updateOnlineBadge);

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    ['inputCatalogFirst', 'inputCatalogUpdate'].forEach((id) => {
      $(id).addEventListener('change', (e) => {
        handleCatalogFileImport(e.target.files[0]);
        e.target.value = '';
      });
    });

    $('btnClearCatalog').addEventListener('click', () => {
      if (!hasCatalogLoaded()) { showToast('目前已經是空白空殼狀態'); return; }
      if (confirm('確定要清除這支手機上的價目表嗎？（您的歷史客戶紀錄會保留，之後可再重新匯入價目檔）')) {
        catalog = { items: [], packages: [], trainingPresets: [], quotePrefix: 'QU-', updatedAt: null };
        orderedGroups = [];
        try { localStorage.removeItem(CATALOG_KEY); } catch (_) {}
        renderCatalogStatus();
        renderShellState();
        showToast('已清除本機價目表');
      }
    });

    $('btnToggleClientExtra').addEventListener('click', () => {
      const box = $('clientExtra');
      const willShow = box.hidden;
      box.hidden = !willShow;
      $('btnToggleClientExtra').textContent = willShow ? '收合更多欄位 ▴' : '展開更多欄位 ▾';
    });

    const fieldMap = [
      ['fClientName', 'clientName'], ['fContactName', 'contactName'], ['fQuoteNo', 'quoteNo'],
      ['fDate', 'date'], ['fClientTel', 'clientTel'], ['fCustomerEmail', 'customerEmail'],
      ['fClientAdd', 'clientAdd'], ['fQuoteName', 'quoteName'], ['fMemo', 'memo']
    ];
    for (const [id, key] of fieldMap) {
      $(id).addEventListener('input', (e) => { draft.client[key] = e.target.value; saveDraftStorage(); });
    }

    document.querySelectorAll('.seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        draft.client.gender = b.dataset.gender;
        document.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('active', x === b));
        saveDraftStorage();
      });
    });

    $('btnNewQuote').addEventListener('click', () => {
      if (!hasCatalogLoaded()) { showToast('請先匯入價目檔（.json）'); return; }
      if (confirm('要開一份全新的空白報價單嗎？（未儲存的草稿會清空，已存的歷史紀錄不受影響）')) {
        draft = createEmptyDraft();
        saveDraftStorage();
        syncClientForm();
        renderCustomItems();
        renderStreamAndSummary();
        switchView('viewQuote');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showToast('已開啟全新空白報價單');
      }
    });

    $('btnExitEdit').addEventListener('click', () => {
      draft.editingId = null;
      draft.client.quoteNo = defaultQuoteNo();
      draft.client.date = todayIso();
      saveDraftStorage();
      syncClientForm();
      showToast('已切換為另存新報價單');
    });

    $('searchInput').addEventListener('input', (e) => { searchQuery = e.target.value; renderStreamList(); });
    $('btnOnlySelected').addEventListener('click', () => {
      onlySelected = !onlySelected;
      $('btnOnlySelected').classList.toggle('active', onlySelected);
      renderStreamList();
    });

    $('btnAddCustom').addEventListener('click', () => {
      draft.customItems.push({ name: '', price: 0 });
      saveDraftStorage();
      renderCustomItems();
    });

    $('btnJumpBottom').addEventListener('click', () => { $('bottomSummary').scrollIntoView({ behavior: 'smooth' }); });
    $('btnSaveRecord').addEventListener('click', () => saveCurrentDraftAsRecord());
    $('btnFloatSave').addEventListener('click', () => saveCurrentDraftAsRecord());

    $('btnCopyLine').addEventListener('click', () => {
      copyText(buildLineSummary(buildRecordFromDraft(draft.editingId)), '已複製報價摘要，可直接貼到 LINE！');
    });

    $('btnExportExcelNow').addEventListener('click', () => {
      const rec = buildRecordFromDraft(draft.editingId);
      if (rec.totals.count === 0) { showToast('請至少勾選一個項目再匯出'); return; }
      openExportModal(rec);
    });

    $('btnCloseExport').addEventListener('click', () => { $('exportModal').hidden = true; });
    $('btnDownloadExcelTxt').addEventListener('click', () => {
      if (!currentExportRecord) return;
      const safeClient = (currentExportRecord.client.clientName || currentExportRecord.client.quoteNo || '報價紀錄').replace(/[\\/:*?"<>|]/g, '');
      const fn = `${safeClient}_匯入Excel.txt`;
      downloadFile(fn, buildExcelImportCode(currentExportRecord), 'text/plain;charset=utf-8');
      showToast(`已下載 ${fn}，傳到電腦點 Excel 匯入即可！`);
    });

    $('btnCopyExcelCode').addEventListener('click', () => {
      if (!currentExportRecord) return;
      copyText(buildExcelImportCode(currentExportRecord), '已複製匯入碼，傳到電腦複製後點 Excel 匯入即可！');
    });

    $('historySearch').addEventListener('input', () => renderHistory());
    $('btnSyncAllCloud').addEventListener('click', () => syncAllToCloud());

    $('fCloudUrl').value = localStorage.getItem(CLOUD_URL_KEY) || '';
    $('btnSaveCloudUrl').addEventListener('click', () => {
      localStorage.setItem(CLOUD_URL_KEY, $('fCloudUrl').value.trim());
      showToast('已儲存 Google 雲端同步網址');
    });
    $('btnTestCloud').addEventListener('click', async () => {
      const url = $('fCloudUrl').value.trim();
      if (!url) { $('cloudTestMsg').textContent = '請先貼上網址再測試。'; return; }
      $('cloudTestMsg').textContent = '正在測試連線...';
      try {
        await fetch(url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'ping' }) });
        $('cloudTestMsg').textContent = '✅ 已成功送出測試訊號！請到您 Google 雲端硬碟的試算表確認。';
      } catch (_) {
        $('cloudTestMsg').textContent = '❌ 連線失敗，請確認手機有網路且網址正確。';
      }
    });

    $('btnBackupAll').addEventListener('click', () => {
      const data = JSON.stringify({ exportedAt: new Date().toISOString(), records: historyRecords }, null, 2);
      downloadFile(`手機報價全部紀錄備份_${todayIso()}.json`, data, 'application/json;charset=utf-8');
      showToast('已匯出全部客戶紀錄備份檔');
    });

    $('inputRestoreBackup').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const obj = JSON.parse(reader.result);
          const list = Array.isArray(obj) ? obj : (obj.records || []);
          if (!Array.isArray(list)) throw new Error('格式不符');
          const map = new Map(historyRecords.map((r) => [r.id, r]));
          for (const r of list) { if (r && r.id) map.set(r.id, r); }
          historyRecords = Array.from(map.values()).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
          saveHistoryStorage();
          renderHistory();
          showToast(`已成功還原 ${list.length} 筆紀錄！`);
        } catch (_) {
          showToast('備份檔格式錯誤，無法還原');
        }
      };
      reader.readAsText(file, 'utf-8');
      e.target.value = '';
    });
  }

  function init() {
    loadStorage();
    renderShellState();
    renderCatalogStatus();
    if (hasCatalogLoaded()) {
      renderPackages();
      renderJumpBar();
      syncClientForm();
      renderCustomItems();
      renderStreamAndSummary();
    }
    updateHistoryBadge();
    updateOnlineBadge();
    bindEvents();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();
