/*
 * Úložiště dat v prohlížeči (localStorage) + záloha do souboru JSON.
 * Data zůstávají jen v tomto prohlížeči — proto export zálohy.
 * V aplikaci pro Windows (window.desktop z electron/preload.js) se data ukládají do souboru
 * %APPDATA%/Faktury/data.json a při každém spuštění se dělá automatická kopie.
 */
(function () {
  'use strict';
  const KEY = 'paws-faktury-v1';
  const desktop = window.desktop || null;

  const DEFAULT_SERVICES = [{ name: 'Petsitting', unit: 'služba', price: 0 }];

  function emptyState() {
    return {
      version: 1,
      settings: {
        brand: 'Paws Prague',
        name: '',
        street: '',
        city: '',
        zip: '',
        ico: '',
        account: '',
        email: '',
        phone: '',
        web: '',
        registry: 'Fyzická osoba zapsaná v živnostenském rejstříku.',
        dueDays: 0,
        numberPattern: '{YYYY}{NNN}',
        secondary: true,
        activityStart: '',
        expenseRate: 0.6,
        applySleva: false,
        defaultNote: 'Děkuji za důvěru a těším se na další setkání s vaším mazlíčkem.',
      },
      clients: [],
      services: DEFAULT_SERVICES.map((s) => ({ id: Core.uid(), ...s })),
      invoices: [],
      lastBackupAt: null,
    };
  }

  /** Opravy starších dat: vzor čísla „{2026}{01}“ a čísla faktur se složenými závorkami. */
  function migrate(st) {
    st.settings.numberPattern = Core.normalizePattern(st.settings.numberPattern);
    // Splatnost 0 dní (platba hned): jednorázově přepíšeme dřívější výchozích 14 dní
    if (!st.settings.dueDaysZero) {
      st.settings.dueDays = 0;
      st.settings.dueDaysZero = true;
    }
    // Dřívější textové pole „pet“ → seznam zvířat
    st.clients.forEach((c) => {
      if (!Array.isArray(c.pets)) {
        c.pets = String(c.pet || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((name) => ({ id: Core.uid(), name, species: '', note: '' }));
      }
      delete c.pet;
    });
    st.invoices.forEach((inv) => {
      if (/[{}]/.test(inv.number)) inv.number = String(inv.number).replace(/[{}]/g, '');
    });
    return st;
  }

  function load() {
    try {
      const raw = desktop ? desktop.loadData() : localStorage.getItem(KEY);
      if (!raw) return emptyState();
      const data = JSON.parse(raw);
      const base = emptyState();
      return migrate({ ...base, ...data, settings: { ...base.settings, ...(data.settings || {}) } });
    } catch (e) {
      console.error('Nepodařilo se načíst data', e);
      return emptyState();
    }
  }

  let state = load();

  // Požádáme prohlížeč, ať data nemaže sám při nedostatku místa / nečinnosti
  if (!desktop && navigator.storage && navigator.storage.persist) {
    navigator.storage.persisted().then((ok) => ok || navigator.storage.persist()).catch(() => {});
  }

  /* ---------- automatické ukládání do souboru (Chrome / Edge na počítači) ---------- */
  // Odkaz na zvolený soubor si pamatujeme v IndexedDB, aby přežil zavření aplikace.
  // V aplikaci pro Windows se ukládá do souboru vždy, tahle funkce prohlížeče tam není potřeba.
  const fileSupported = !desktop && typeof window.showSaveFilePicker === 'function';
  let fileHandle = null;
  let fileStatus = 'off'; // off | ok | needs-permission | error

  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('faktury-file', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const tx = req.result.transaction('kv', mode);
        const r = fn(tx.objectStore('kv'));
        tx.oncomplete = () => resolve(r && r.result);
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  async function writeFile() {
    if (!fileHandle) return;
    try {
      if ((await fileHandle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        fileStatus = 'needs-permission';
        return;
      }
      const w = await fileHandle.createWritable();
      await w.write(JSON.stringify(state, null, 2));
      await w.close();
      fileStatus = 'ok';
      state.lastFileSaveAt = new Date().toISOString();
    } catch (e) {
      console.error('Automatické uložení do souboru selhalo', e);
      fileStatus = 'error';
    }
  }

  async function chooseFile() {
    fileHandle = await window.showSaveFilePicker({
      suggestedName: 'faktury-data.json',
      types: [{ description: 'Data faktur', accept: { 'application/json': ['.json'] } }],
    });
    await idb('readwrite', (s) => s.put(fileHandle, 'handle'));
    await writeFile();
  }

  async function grantFile() {
    if (fileHandle && (await fileHandle.requestPermission({ mode: 'readwrite' })) === 'granted') await writeFile();
  }

  async function stopFile() {
    fileHandle = null;
    fileStatus = 'off';
    await idb('readwrite', (s) => s.delete('handle'));
  }

  const fileReady = fileSupported
    ? idb('readonly', (s) => s.get('handle'))
        .then(async (h) => {
          if (!h) return;
          fileHandle = h;
          fileStatus = (await h.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'ok' : 'needs-permission';
        })
        .catch(() => {})
    : Promise.resolve();

  let writeTimer;
  function save() {
    try {
      if (desktop) {
        const r = desktop.saveData(JSON.stringify(state));
        if (r !== true) throw new Error(r || 'zápis do souboru selhal');
        return true;
      }
      localStorage.setItem(KEY, JSON.stringify(state));
      clearTimeout(writeTimer);
      writeTimer = setTimeout(writeFile, 400);
      return true;
    } catch (e) {
      console.error('Nepodařilo se uložit data', e);
      return false;
    }
  }

  function exportJson() {
    state.lastBackupAt = new Date().toISOString();
    save();
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'faktury-zaloha-' + Core.todayIso() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function importJson(text) {
    const data = JSON.parse(text);
    if (desktop && data && Array.isArray(data.invoices)) desktop.backupNow('before-restore');
    if (!data || !Array.isArray(data.invoices) || !data.settings) {
      throw new Error('Soubor nevypadá jako záloha faktur.');
    }
    const base = emptyState();
    state = migrate({ ...base, ...data, settings: { ...base.settings, ...data.settings } });
    save();
  }

  window.Store = {
    get state() {
      return state;
    },
    save,
    file: {
      supported: fileSupported,
      ready: fileReady,
      get status() {
        return fileStatus;
      },
      get name() {
        return fileHandle ? fileHandle.name : '';
      },
      choose: chooseFile,
      grant: grantFile,
      stop: stopFile,
    },
    exportJson,
    importJson,
    desktop,
    isConfigured() {
      const s = state.settings;
      return Boolean(s.name && s.ico && s.account);
    },
  };
})();
