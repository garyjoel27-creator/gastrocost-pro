/**
 * GastroCost PRO — Test Harness & DOM Emulation Engine
 * Zero-dependency, pure Node.js test environment using vm context.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const INDEX_HTML_PATH = path.join(ROOT_DIR, 'index.html');
const SW_JS_PATH = path.join(ROOT_DIR, 'sw.js');

/**
 * Reads and caches source files
 */
function getIndexHtml() {
  return fs.readFileSync(INDEX_HTML_PATH, 'utf8');
}

function getServiceWorkerJs() {
  return fs.readFileSync(SW_JS_PATH, 'utf8');
}

function extractScriptFromHtml(html) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/i);
  if (!match) {
    throw new Error('Could not find <script> tag in index.html');
  }
  return match[1];
}

/**
 * Lightweight Virtual DOM Node Mock
 */
class VirtualElement {
  constructor(tagName = 'div', id = '', className = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.className = className;
    this._classList = new Set(className.split(/\s+/).filter(Boolean));
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.value = '';
    this.type = 'text';
    this.checked = false;
    this._innerText = '';
    this._innerHTML = '';
    this.children = [];
    this.parentElement = null;
    this.listeners = {};
    this.disabled = false;
  }

  get className() { return Array.from(this._classList).join(' '); }
  set className(val) { this._classList = new Set(String(val || '').split(/\s+/).filter(Boolean)); }

  get classList() {
    return {
      add: (...classes) => classes.forEach(c => this._classList.add(c)),
      remove: (...classes) => classes.forEach(c => this._classList.delete(c)),
      toggle: (c, force) => {
        if (force === true) { this._classList.add(c); return true; }
        if (force === false) { this._classList.delete(c); return false; }
        if (this._classList.has(c)) { this._classList.delete(c); return false; }
        this._classList.add(c);
        return true;
      },
      contains: (c) => this._classList.has(c),
      toString: () => Array.from(this._classList).join(' ')
    };
  }

  get innerText() { return this._innerText; }
  set innerText(val) { this._innerText = String(val); }

  get textContent() { return this._innerText; }
  set textContent(val) { this._innerText = String(val); }

  get innerHTML() { return this._innerHTML; }
  set innerHTML(val) { this._innerHTML = String(val); }

  setAttribute(k, v) { this.attributes[k] = String(v); if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); }
  getAttribute(k) { return this.attributes[k] !== undefined ? this.attributes[k] : null; }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }

  addEventListener(event, handler) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(handler);
  }

  removeEventListener(event, handler) {
    if (!this.listeners[event]) return;
    this.listeners[event] = this.listeners[event].filter(h => h !== handler);
  }

  dispatchEvent(event) {
    const type = typeof event === 'string' ? event : event.type;
    const ev = typeof event === 'object' ? event : { type, target: this, preventDefault: () => {} };
    if (!ev.target) ev.target = this;
    if (!ev.closest) ev.closest = (sel) => this.closest(sel);
    if (this.listeners[type]) {
      this.listeners[type].forEach(h => h.call(this, ev));
    }
  }

  closest(selector) {
    let curr = this;
    while (curr) {
      if (selector.startsWith('.')) {
        if (curr.classList && curr.classList.contains(selector.slice(1))) return curr;
      } else if (selector.startsWith('#')) {
        if (curr.id === selector.slice(1)) return curr;
      } else if (curr.tagName && curr.tagName.toLowerCase() === selector.toLowerCase()) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  querySelector(sel) {
    const list = this.querySelectorAll(sel);
    return list.length > 0 ? list[0] : null;
  }

  querySelectorAll(sel) {
    const results = [];
    const traverse = (node) => {
      if (!node || !node.children) return;
      for (const child of node.children) {
        let match = false;
        if (sel.startsWith('#') && child.id === sel.slice(1)) match = true;
        else if (sel.startsWith('.') && child.classList && child.classList.contains(sel.slice(1))) match = true;
        else if (child.tagName && child.tagName.toLowerCase() === sel.toLowerCase()) match = true;
        if (match) results.push(child);
        traverse(child);
      }
    };
    traverse(this);
    return results;
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      child.parentElement = null;
      this.children.splice(idx, 1);
    }
    return child;
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
    }
  }

  focus() {}
  scrollIntoView() {}
  click() { this.dispatchEvent('click'); }
  reset() {
    this.value = '';
    this.checked = false;
  }
}

/**
 * Creates a sandbox environment with mocked DOM and browser APIs
 */
function createSandbox(initialStorage = {}, initialIdb = null) {
  const elementsById = new Map();
  const allElements = [];

  function getOrCreateElement(id, tag = 'div', className = '') {
    if (elementsById.has(id)) return elementsById.get(id);
    const el = new VirtualElement(tag, id, className);
    if (id && id.endsWith('-modal')) el.classList.add('modal-overlay');
    elementsById.set(id, el);
    allElements.push(el);
    return el;
  }

  // Prepopulate standard UI elements from index.html
  const standardIds = [
    'form-ing', 'ing-name', 'ing-net', 'ing-waste', 'ing-price', 'ing-cat', 'ing-unit',
    'ing-allergens-grid', 'cfg-scale', 'notes-toggle', 'notes-section', 'tbl-body',
    'lib-list', 'lib-search', 'kview-title', 'kview-meta', 'kview-ing-list',
    'kview-photo-box', 'kview-notes', 'kview-allergens', 'save-ind', 'cfg-theme',
    'form-cat-add', 'cat-name', 'cat-price', 'cat-waste', 'cat-cat', 'cat-unit',
    'cat-search', 'cat-tbl-body', 'export-modal', 'tab-escandallo', 'tab-cocina',
    'tab-finanzas', 'tab-catalogo', 'bottom-nav', 'vendor-dropzone', 'vendor-file-input',
    'vendor-preview-modal', 'recipe-book-modal',
    'recipe-photo-input', 'recipe-photo-camera-input', 'recipe-photo-gallery-input',
    'photo-source-modal', 'btn-close-photo-modal', 'btn-cancel-photo-modal',
    'btn-modal-camera', 'btn-modal-gallery', 'btn-modal-delete-photo',
    'btn-quick-camera', 'btn-quick-gallery', 'btn-remove-photo',
    'new-recipe-modal', 'form-new-recipe', 'new-recipe-name', 'new-recipe-portions',
    'new-subrecipe-yield', 'new-subrecipe-unit', 'new-recipe-fcgoal',
    'btn-portions-dec', 'btn-portions-inc', 'card-type-dish', 'card-type-subrecipe',
    'box-new-portions', 'box-new-subrecipe-fields', 'btn-confirm-new-recipe',
    'btn-close-new-recipe-modal', 'btn-cancel-new-recipe',
    'tab-appcc', 'appcc-responsible', 'appcc-chambers-grid', 'appcc-temp-logs-body',
    'appcc-labels-body', 'appcc-ld-daily-body', 'appcc-ld-periodic-body',
    'appcc-label-search', 'appcc-label-recipe', 'appcc-label-custom-name', 'appcc-label-batch',
    'appcc-label-supplier-lot', 'appcc-label-prep-date', 'appcc-label-expiry',
    'appcc-label-storage', 'appcc-label-qty', 'appcc-label-format', 'appcc-label-copies',
    'appcc-label-allergens', 'appcc-thermal-preview', 'appcc-trace-search', 'appcc-trace-filter',
    'appcc-kpi-temps', 'appcc-kpi-temps-sub', 'appcc-kpi-labels', 'appcc-kpi-labels-sub',
    'appcc-kpi-ld', 'appcc-kpi-ld-sub', 'appcc-sticker-print',
    'appcc-presets-panel', 'appcc-presets-venue', 'appcc-presets-grid', 'appcc-closures-card',
    'appcc-outbox-badge', 'appcc-folder-status', 'appcc-cloud-status', 'appcc-closure-shift',
    'appcc-closure-notes', 'appcc-closure-reset-ld', 'appcc-archive-webhook', 'appcc-gas-code',
    'appcc-closure-from', 'appcc-closure-to', 'appcc-closures-body',
    'tab-albaranes', 'tab-btn-albaranes', 'alb-supplier', 'alb-supplier-cif', 'alb-number', 'alb-date',
    'alb-temp-regime', 'alb-temp-val', 'alb-sanitary-status', 'alb-chk-integrity', 'alb-chk-vehicle',
    'alb-incident-note', 'alb-paste-text', 'alb-draft-lines-body', 'alb-draft-total', 'alb-price-alert-banner',
    'alb-opt-update-prices', 'alb-opt-add-new', 'alb-opt-send-appcc', 'alb-history-search',
    'alb-history-filter', 'alb-history-body', 'alb-kpi-count', 'alb-kpi-spend',
    'alb-kpi-spikes', 'alb-kpi-incidents', 'alb-doc-preview', 'alb-ocr-status',
    'settings-master-folder-status', 'btn-settings-link-master-folder', 'btn-appcc-test-webhook', 'btn-book-share-drive',
    'bcg-table-body', 'bcg-total-revenue', 'bcg-total-profit', 'bcg-avg-popularity', 'bcg-avg-margin',
    'weekly-radar-card', 'rad-quick-paste-wrap', 'fin-quick-prices-text', 'rad-kpi-count',
    'rad-kpi-monthly-loss', 'rad-kpi-top-ing', 'rad-kpi-health', 'rad-dishes-body',
    'briefing-section', 'briefing-cocina-box', 'briefing-sala-box',
    'cfg-brand-restaurant', 'cfg-brand-chef', 'legal-modal', 'hdr-shield-label',
    'saas-grace-banner', 'saas-grace-text', 'btn-grace-renew-wa', 'btn-brigade-lock', 'btn-open-superadmin',
    'settings-ai-section', 'settings-saas-section', 'settings-plan-badge', 'btn-settings-logout',
    'saas-login-overlay', 'saas-login-email', 'saas-login-pass', 'btn-saas-login', 'saas-login-feedback',
    'saas-locked-overlay', 'saas-locked-reason', 'btn-saas-renew-wa', 'btn-saas-locked-export',
    'brigade-pin-modal', 'brigade-pin-input', 'pin-modal-feedback',
    'saas-onboarding-modal', 'onb-restaurant', 'onb-chef', 'onb-tax-preset', 'onb-pin', 'onb-load-demos', 'onb-accept-dpa',
    'superadmin-modal', 'sa-tenants-list', 'legal-lssi-box', 'legal-dpa-status', 'btn-download-dpa',
    'exec-today-strip', 'exec-card-fc', 'exec-kpi-fc', 'exec-kpi-fc-sub', 'exec-card-alerts', 'exec-kpi-alerts', 'exec-kpi-spend', 'exec-kpi-appcc', 'exec-kpi-appcc-sub',
    'settings-change-pass-wrap', 'cfg-new-password', 'btn-settings-change-pass'
  ];
  standardIds.forEach(id => getOrCreateElement(id));

  const storage = Object.assign({}, initialStorage);
  const localStorageMock = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
    clear: () => { Object.keys(storage).forEach(k => delete storage[k]); }
  };

  const documentBody = new VirtualElement('body', 'body');
  const documentHead = new VirtualElement('head', 'head');

  const documentMock = {
    body: documentBody,
    head: documentHead,
    getElementById: (id) => getOrCreateElement(id),
    createElement: (tag) => {
      const el = new VirtualElement(tag);
      allElements.push(el);
      return el;
    },
    querySelector: (sel) => {
      if (sel.startsWith('#')) return getOrCreateElement(sel.slice(1));
      if (sel === 'body') return documentBody;
      if (sel === 'head') return documentHead;
      return allElements.find(el => {
        if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
        return el.tagName.toLowerCase() === sel.toLowerCase();
      }) || getOrCreateElement('mock-' + Math.random().toString(36).slice(2, 6));
    },
    querySelectorAll: (sel) => {
      if (sel === '.cfg') {
        const fields = ['portions', 'taxRate', 'fcGoal', 'customPVP', 'dishName', 'currency', 'notes'];
        return fields.map(k => {
          const el = getOrCreateElement('cfg-' + k, 'input');
          el.dataset.k = k;
          el.classList.add('cfg');
          return el;
        });
      }
      if (sel === '.tab-btn') {
        return ['tab-escandallo', 'tab-cocina', 'tab-finanzas', 'tab-catalogo', 'tab-albaranes', 'tab-appcc'].map(t => {
          const btn = getOrCreateElement('btn-' + t, 'button', 'tab-btn');
          btn.dataset.tab = t;
          return btn;
        });
      }
      if (sel === '.tab-content') {
        return ['tab-escandallo', 'tab-cocina', 'tab-finanzas', 'tab-catalogo', 'tab-albaranes', 'tab-appcc'].map(t => getOrCreateElement(t, 'div', 'tab-content'));
      }
      if (sel.includes('checkbox')) {
        return [];
      }
      return allElements.filter(el => {
        if (sel.startsWith('.')) {
          const classes = sel.slice(1).split('.');
          return classes.every(c => el.classList.contains(c));
        }
        if (sel.startsWith('#')) return el.id === sel.slice(1);
        return el.tagName.toLowerCase() === sel.toLowerCase();
      });
    },
    listeners: {},
    addEventListener(event, handler) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(handler);
    },
    removeEventListener(event, handler) {
      if (!this.listeners[event]) return;
      this.listeners[event] = this.listeners[event].filter(h => h !== handler);
    },
    dispatchEvent(event, detail) {
      const type = typeof event === 'string' ? event : event.type;
      const ev = Object.assign({ type, target: this, preventDefault: () => {} }, typeof event === 'object' ? event : detail);
      if (this.listeners[type]) {
        this.listeners[type].forEach(h => h.call(this, ev));
      }
    },
    createDocumentFragment: () => {
      const frag = new VirtualElement('fragment');
      allElements.push(frag);
      return frag;
    },
    createRange: () => ({
      selectNodeContents: () => {},
      collapse: () => {}
    })
  };

  const windowMock = {
    location: { protocol: 'http:', origin: 'http://localhost', reload: () => {} },
    navigator: {
      onLine: true,
      serviceWorker: {
        register: () => Promise.resolve({ scope: '/' }),
        addEventListener: () => {}
      },
      canShare: (data) => true,
      share: (data) => Promise.resolve()
    },
    localStorage: localStorageMock,
    document: documentMock,
    getSelection: () => ({ removeAllRanges: () => {}, addRange: () => {} }),
    scrollTo: () => {},
    scroll: () => {},
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    Intl: global.Intl,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
    console: console,
    Date: Date,
    Math: Math,
    Array: Array,
    Object: Object,
    String: String,
    Number: Number,
    Boolean: Boolean,
    RegExp: RegExp,
    Error: Error,
    Promise: Promise,
    JSON: JSON,
    listeners: {},
    addEventListener(event, handler) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(handler);
    },
    removeEventListener(event, handler) {
      if (!this.listeners[event]) return;
      this.listeners[event] = this.listeners[event].filter(h => h !== handler);
    },
    dispatchEvent(event, detail) {
      const type = typeof event === 'string' ? event : event.type;
      const ev = Object.assign({ type, target: this, preventDefault: () => {} }, typeof event === 'object' ? event : detail);
      if (this.listeners[type]) {
        this.listeners[type].forEach(h => h.call(this, ev));
      }
    },
    Set: Set,
    Map: Map
  };
  windowMock.window = windowMock;
  windowMock.File = function(parts, name, opts) {
    this.parts = parts;
    this.name = name;
    this.type = opts ? opts.type : '';
  };
  windowMock.Blob = function(parts, opts) {
    this.parts = parts;
    this.type = opts ? opts.type : '';
  };

  // Emulate persistent storage and IndexedDB
  windowMock.navigator.storage = {
    persist: () => Promise.resolve(true),
    persisted: () => Promise.resolve(true)
  };

  const idbStores = initialIdb ? JSON.parse(JSON.stringify(initialIdb)) : {};
  const indexedDBMock = {
    _stores: idbStores,
    open: (name, version) => {
      const req = {
        result: {
          objectStoreNames: { contains: (s) => !!idbStores[s] },
          createObjectStore: (s) => { idbStores[s] = idbStores[s] || {}; return idbStores[s]; },
          transaction: (storeName, mode) => {
            const currentStore = idbStores[storeName] || (idbStores[storeName] = {});
            const tx = {
              objectStore: () => ({
                put: (val, key) => {
                  currentStore[key] = JSON.parse(JSON.stringify(val));
                  const r = { onsuccess: null, onerror: null };
                  setTimeout(() => { if (r.onsuccess) r.onsuccess({ target: r }); }, 0);
                  return r;
                },
                get: (key) => {
                  const r = { result: currentStore[key] !== undefined ? JSON.parse(JSON.stringify(currentStore[key])) : undefined, onsuccess: null, onerror: null };
                  setTimeout(() => { if (r.onsuccess) r.onsuccess({ target: r }); }, 0);
                  return r;
                }
              }),
              oncomplete: null,
              onerror: null,
              onabort: null
            };
            setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0);
            return tx;
          },
          close: () => {},
          onversionchange: null,
          onclose: null
        },
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null
      };
      setTimeout(() => {
        if (req.onupgradeneeded) req.onupgradeneeded({ target: req });
        if (req.onsuccess) req.onsuccess({ target: req });
      }, 0);
      return req;
    }
  };
  windowMock.indexedDB = indexedDBMock;

  const sandbox = {
    window: windowMock,
    document: documentMock,
    localStorage: localStorageMock,
    navigator: windowMock.navigator,
    indexedDB: indexedDBMock,
    location: windowMock.location,
    Intl: global.Intl,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
    console: {
      log: () => {},
      warn: () => {},
      error: () => {},
      info: () => {}
    },
    Date: Date,
    Math: Math,
    Array: Array,
    Object: Object,
    String: String,
    Number: Number,
    Boolean: Boolean,
    RegExp: RegExp,
    Error: Error,
    Promise: Promise,
    JSON: JSON,
    Set: Set,
    Map: Map,
    Event: function(type) { this.type = type; },
    CustomEvent: function(type, opts) { this.type = type; this.detail = opts ? opts.detail : null; },
    File: function(parts, name, opts) {
      this.parts = parts;
      this.name = name;
      this.type = opts ? opts.type : '';
    },
    Blob: function(parts, opts) {
      this.parts = parts;
      this.type = opts ? opts.type : '';
    },
    FileReader: function() {
      this.readAsText = function(file) {
        setTimeout(() => {
          if (this.onload) this.onload({ target: { result: file.content || file } });
        }, 0);
      };
    },
    debounce: function(fn, ms) { return fn; },
    toast: function(msg, type) {}
  };

  return sandbox;
}

/**
 * Compiles and loads GastroCost code into a sandbox
 */
function loadGastroCostApp(options = {}) {
  const html = getIndexHtml();
  const jsCode = extractScriptFromHtml(html);
  const sandbox = createSandbox(options.initialStorage, options.initialIdb);
  const context = vm.createContext(sandbox);

  // Parse and run script in VM
  const script = new vm.Script(jsCode, { filename: 'index.html.js' });
  script.runInContext(context);

  return {
    context,
    sandbox,
    window: sandbox.window,
    document: sandbox.document,
    localStorage: sandbox.localStorage,
    indexedDB: sandbox.window.indexedDB,
    idbStores: sandbox.window.indexedDB._stores,
    GC: sandbox.window.GC || sandbox.GC,
    gc: sandbox.window.gc || sandbox.gc,
    ALLERGENS: sandbox.ALLERGENS,
    INGREDIENTS_MASTER: sandbox.INGREDIENTS_MASTER
  };
}

/**
 * Standard Mathematical Specifications for GastroCost PRO
 * Authoritative reference calculations derived from PROJECT.md & ORIGINAL_REQUEST.md
 */
const CULINARY_MATH = {
  // Gross quantity from net and waste %
  calcGross(net, waste) {
    if (waste >= 100) throw new Error('Waste cannot be >= 100%');
    return net / (1 - (waste || 0) / 100);
  },

  // Ingredient cost
  calcCost(net, waste, price, unit = 'g') {
    const gross = this.calcGross(net, waste);
    if (unit === 'ud') {
      return gross * price;
    }
    // For 'g' or 'ml', price is per kg/L (divide by 1000)
    return (gross / 1000) * price;
  },

  // Sub-recipe normalized unit price (€/kg, €/L, or €/ud)
  calcSubRecipeUnitPrice(batchCost, yieldQty, yieldUnit = 'g') {
    if (!yieldQty || yieldQty <= 0) return 0;
    if (yieldUnit === 'kg' || yieldUnit === 'L') {
      // batchCost / yieldQty gives €/kg or €/L
      return batchCost / yieldQty;
    }
    if (yieldUnit === 'g' || yieldUnit === 'ml') {
      // batchCost / yieldQty * 1000 gives €/kg or €/L
      return (batchCost / yieldQty) * 1000;
    }
    if (yieldUnit === 'ud') {
      // batchCost / yieldQty gives €/ud
      return batchCost / yieldQty;
    }
    return batchCost / yieldQty;
  },

  // Dynamic scaled quantity for production mode
  calcScaledQty(baseNet, targetPortions, basePortions) {
    const baseP = Math.max(1, basePortions || 1);
    return baseNet * (targetPortions / baseP);
  },

  // Food cost percentage
  calcFoodCostPercent(costPerPortion, netSellingPrice) {
    if (!netSellingPrice || netSellingPrice <= 0) return 0;
    return (costPerPortion / netSellingPrice) * 100;
  }
};

module.exports = {
  ROOT_DIR,
  INDEX_HTML_PATH,
  SW_JS_PATH,
  getIndexHtml,
  getServiceWorkerJs,
  extractScriptFromHtml,
  createSandbox,
  loadGastroCostApp,
  CULINARY_MATH
};
