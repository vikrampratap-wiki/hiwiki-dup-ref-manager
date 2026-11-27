'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');

const DEFAULT_BUNDLE_PATH = path.resolve(__dirname, '../../../dist/DupRefFixer.js');

/**
 * Spec-compliant CSS.escape polyfill for JSDOM environments that lack it.
 * @param {string} value
 * @returns {string}
 */
function cssEscape(value) {
    if (arguments.length === 0) {
        throw new TypeError('`CSS.escape` requires an argument.');
    }
    const string = String(value);
    const length = string.length;
    let index = -1;
    let result = '';
    const firstCodeUnit = string.charCodeAt(0);

    if (length === 1 && firstCodeUnit === 0x002d) {
        return '\\' + string;
    }

    while (++index < length) {
        const codeUnit = string.charCodeAt(index);
        if (codeUnit === 0x0000) {
            result += '\uFFFD';
            continue;
        }
        if (
            (codeUnit >= 0x0001 && codeUnit <= 0x001f) ||
            codeUnit === 0x007f ||
            (index === 0 && codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
            (index === 1 && codeUnit >= 0x0030 && codeUnit <= 0x0039 && firstCodeUnit === 0x002d)
        ) {
            result += '\\' + codeUnit.toString(16) + ' ';
            continue;
        }
        if (
            codeUnit >= 0x0080 ||
            codeUnit === 0x002d ||
            codeUnit === 0x005f ||
            (codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
            (codeUnit >= 0x0041 && codeUnit <= 0x005a) ||
            (codeUnit >= 0x0061 && codeUnit <= 0x007a)
        ) {
            result += string.charAt(index);
            continue;
        }
        result += '\\' + string.charAt(index);
    }
    return result;
}

function escapeHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * Parse an HTML string into DOM nodes safely, handling table-row/cell/option wrappers.
 * @param {Document} doc
 * @param {string} htmlStr
 * @returns {Node[]}
 */
function parseHtmlToNodes(doc, htmlStr) {
    const trimmed = String(htmlStr).trim();
    if (!trimmed) return [];
    const tagMatch = trimmed.match(/^<\s*([a-z0-9-]+)(?=[\s>/])/i);
    const tag = tagMatch ? tagMatch[1].toLowerCase() : '';

    if (tag === 'tr') {
        const table = doc.createElement('table');
        const tbody = doc.createElement('tbody');
        table.appendChild(tbody);
        tbody.innerHTML = trimmed;
        return Array.from(tbody.childNodes);
    }
    if (tag === 'td' || tag === 'th') {
        const table = doc.createElement('table');
        const tbody = doc.createElement('tbody');
        const tr = doc.createElement('tr');
        tbody.appendChild(tr);
        table.appendChild(tbody);
        tr.innerHTML = trimmed;
        return Array.from(tr.childNodes);
    }
    if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot' || tag === 'colgroup' || tag === 'caption') {
        const table = doc.createElement('table');
        table.innerHTML = trimmed;
        return Array.from(table.childNodes);
    }
    if (tag === 'option' || tag === 'optgroup') {
        const select = doc.createElement('select');
        select.innerHTML = trimmed;
        return Array.from(select.childNodes);
    }

    const div = doc.createElement('div');
    div.innerHTML = trimmed;
    return Array.from(div.childNodes);
}

/**
 * Split top-level comma-separated CSS selectors (ignoring commas inside brackets/parens).
 * @param {string} selector
 * @returns {string[]}
 */
function splitSelectors(selector) {
    const out = [];
    let current = '';
    let parenDepth = 0;
    let bracketDepth = 0;
    let quote = '';
    for (let i = 0; i < selector.length; i++) {
        const ch = selector[i];
        if (quote) {
            current += ch;
            if (ch === quote && selector[i - 1] !== '\\') quote = '';
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
        } else if (ch === '(') {
            parenDepth++;
            current += ch;
        } else if (ch === ')') {
            parenDepth = Math.max(0, parenDepth - 1);
            current += ch;
        } else if (ch === '[') {
            bracketDepth++;
            current += ch;
        } else if (ch === ']') {
            bracketDepth = Math.max(0, bracketDepth - 1);
            current += ch;
        } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
            if (current.trim()) out.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    if (current.trim()) out.push(current.trim());
    return out;
}

function isElementVisible(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
        if (cur.hasAttribute('hidden')) return false;
        if (cur.style && cur.style.display === 'none') return false;
        cur = cur.parentElement;
    }
    return true;
}

function matchesSingleSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const parts = splitSelectors(sel);
    if (parts.length > 1) {
        return parts.some((p) => matchesSingleSelector(el, p));
    }
    const s = parts[0] || '';
    if (!s) return false;

    if (s === ':visible') return isElementVisible(el);
    if (s === ':hidden') return !isElementVisible(el);

    if (s.includes(':visible') || s.includes(':hidden')) {
        const checkVis = s.includes(':visible');
        const cleaned = s.replace(/:visible/g, '').replace(/:hidden/g, '').trim();
        const baseOk = cleaned ? matchesSingleSelector(el, cleaned) : true;
        return baseOk && (checkVis ? isElementVisible(el) : !isElementVisible(el));
    }

    try {
        return el.matches(s);
    } catch (_e) {
        return false;
    }
}

function querySelectorAllWithPseudo(root, selector) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const parts = splitSelectors(selector);
    if (parts.length > 1) {
        const seen = new Set();
        const combined = [];
        for (const p of parts) {
            for (const el of querySelectorAllWithPseudo(root, p)) {
                if (!seen.has(el)) {
                    seen.add(el);
                    combined.push(el);
                }
            }
        }
        return combined;
    }
    const single = parts[0] || '';
    if (!single) return [];

    if (!/:(?:visible|hidden)\b/.test(single)) {
        try {
            return Array.from(root.querySelectorAll(single));
        } catch (_e) {
            return [];
        }
    }

    const baseSelector = single
        .replace(/:(?:visible|hidden)\b/g, '')
        .replace(/,\s*$/, '')
        .trim() || '*';
    let candidates;
    try {
        candidates = Array.from(root.querySelectorAll(baseSelector));
    } catch (_e) {
        candidates = Array.from(root.querySelectorAll('*'));
    }
    return candidates.filter((el) => matchesSingleSelector(el, single));
}

/**
 * Lightweight, faithful jQuery shim over JSDOM DOM with zero extra npm dependencies.
 * @param {Window} win
 * @param {Document} doc
 */
function createJQueryShim(win, doc) {
    const eventStore = new WeakMap();
    const dataStore = new WeakMap();
    const readyQueue = [];
    let isReady = false;

    function getElEvents(el) {
        let map = eventStore.get(el);
        if (!map) {
            map = new Map();
            eventStore.set(el, map);
        }
        return map;
    }

    function createEventObject(type, target, currentTarget) {
        let defaultPrevented = false;
        let propagationStopped = false;
        return {
            type,
            target,
            currentTarget,
            which: 1,
            preventDefault() {
                defaultPrevented = true;
            },
            isDefaultPrevented() {
                return defaultPrevented;
            },
            stopPropagation() {
                propagationStopped = true;
            },
            isPropagationStopped() {
                return propagationStopped;
            }
        };
    }

    function dispatchJQueryEvent(startEl, eventName, extraArgs) {
        let cur = startEl;
        let propagationStopped = false;
        while (cur && cur.nodeType === 1 && !propagationStopped) {
            const map = eventStore.get(cur);
            if (map && map.has(eventName)) {
                const listeners = map.get(eventName).slice();
                for (const entry of listeners) {
                    if (entry.selector) {
                        // Find closest matching element between startEl and cur (exclusive of cur? inclusive up to cur)
                        let matchEl = startEl;
                        while (matchEl && matchEl !== cur) {
                            if (matchesSingleSelector(matchEl, entry.selector)) {
                                break;
                            }
                            matchEl = matchEl.parentElement;
                        }
                        if (matchEl && matchEl !== cur && matchesSingleSelector(matchEl, entry.selector)) {
                            const evt = createEventObject(eventName, startEl, matchEl);
                            entry.handler.apply(matchEl, [evt].concat(extraArgs || []));
                            if (evt.isPropagationStopped()) {
                                propagationStopped = true;
                                break;
                            }
                        }
                    } else {
                        const evt = createEventObject(eventName, startEl, cur);
                        entry.handler.apply(cur, [evt].concat(extraArgs || []));
                        if (evt.isPropagationStopped()) {
                            propagationStopped = true;
                            break;
                        }
                    }
                }
            }
            cur = cur.parentElement;
        }
    }

    function toCamelCase(str) {
        return str.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    }

    function normalizeAppendable(item) {
        if (item == null || item === false) return [];
        if (typeof item === 'string' || typeof item === 'number') {
            return parseHtmlToNodes(doc, String(item));
        }
        if (item instanceof JQ) {
            return item.toArray();
        }
        if (Array.isArray(item)) {
            const flat = [];
            for (const sub of item) flat.push(...normalizeAppendable(sub));
            return flat;
        }
        if (item && typeof item.nodeType === 'number') {
            return [item];
        }
        return [];
    }

    class JQ {
        constructor(elements) {
            const arr = elements || [];
            this.length = arr.length;
            for (let i = 0; i < arr.length; i++) {
                this[i] = arr[i];
            }
        }

        toArray() {
            const res = [];
            for (let i = 0; i < this.length; i++) res.push(this[i]);
            return res;
        }

        get(idx) {
            if (idx === undefined) return this.toArray();
            const i = idx < 0 ? this.length + idx : idx;
            return this[i];
        }

        eq(idx) {
            const i = idx < 0 ? this.length + idx : idx;
            return new JQ(this[i] ? [this[i]] : []);
        }

        first() {
            return this.eq(0);
        }

        last() {
            return this.eq(this.length - 1);
        }

        each(fn) {
            for (let i = 0; i < this.length; i++) {
                const res = fn.call(this[i], i, this[i]);
                if (res === false) break;
            }
            return this;
        }

        map(fn) {
            const out = [];
            for (let i = 0; i < this.length; i++) {
                const val = fn.call(this[i], i, this[i]);
                if (val != null) {
                    if (Array.isArray(val)) out.push(...val);
                    else out.push(val);
                }
            }
            return new JQ(out);
        }

        find(selector) {
            const seen = new Set();
            const found = [];
            for (let i = 0; i < this.length; i++) {
                for (const el of querySelectorAllWithPseudo(this[i], selector)) {
                    if (!seen.has(el)) {
                        seen.add(el);
                        found.push(el);
                    }
                }
            }
            return new JQ(found);
        }

        children(selector) {
            const out = [];
            for (let i = 0; i < this.length; i++) {
                const kids = Array.from(this[i].children || []);
                for (const k of kids) {
                    if (!selector || matchesSingleSelector(k, selector)) out.push(k);
                }
            }
            return new JQ(out);
        }

        parent() {
            const out = [];
            const seen = new Set();
            for (let i = 0; i < this.length; i++) {
                const p = this[i].parentElement;
                if (p && !seen.has(p)) {
                    seen.add(p);
                    out.push(p);
                }
            }
            return new JQ(out);
        }

        closest(selector) {
            const out = [];
            const seen = new Set();
            for (let i = 0; i < this.length; i++) {
                let cur = this[i];
                while (cur && cur.nodeType === 1) {
                    if (matchesSingleSelector(cur, selector)) {
                        if (!seen.has(cur)) {
                            seen.add(cur);
                            out.push(cur);
                        }
                        break;
                    }
                    cur = cur.parentElement;
                }
            }
            return new JQ(out);
        }

        next(selector) {
            const out = [];
            for (let i = 0; i < this.length; i++) {
                const sib = this[i].nextElementSibling;
                if (sib && (!selector || matchesSingleSelector(sib, selector))) out.push(sib);
            }
            return new JQ(out);
        }

        prev(selector) {
            const out = [];
            for (let i = 0; i < this.length; i++) {
                const sib = this[i].previousElementSibling;
                if (sib && (!selector || matchesSingleSelector(sib, selector))) out.push(sib);
            }
            return new JQ(out);
        }

        filter(selOrFn) {
            const arr = this.toArray();
            if (typeof selOrFn === 'function') {
                return new JQ(arr.filter((el, idx) => selOrFn.call(el, idx, el)));
            }
            return new JQ(arr.filter((el) => matchesSingleSelector(el, selOrFn)));
        }

        not(selOrFn) {
            const arr = this.toArray();
            if (typeof selOrFn === 'function') {
                return new JQ(arr.filter((el, idx) => !selOrFn.call(el, idx, el)));
            }
            return new JQ(arr.filter((el) => !matchesSingleSelector(el, selOrFn)));
        }

        is(sel) {
            for (let i = 0; i < this.length; i++) {
                if (typeof sel === 'function') {
                    if (sel.call(this[i], i, this[i])) return true;
                } else if (matchesSingleSelector(this[i], sel)) {
                    return true;
                }
            }
            return false;
        }

        hasClass(cls) {
            for (let i = 0; i < this.length; i++) {
                if (this[i].classList && this[i].classList.contains(cls)) return true;
            }
            return false;
        }

        addClass(cls) {
            const classes = String(cls).trim().split(/\s+/).filter(Boolean);
            for (let i = 0; i < this.length; i++) {
                if (this[i].classList) this[i].classList.add(...classes);
            }
            return this;
        }

        removeClass(cls) {
            const classes = String(cls).trim().split(/\s+/).filter(Boolean);
            for (let i = 0; i < this.length; i++) {
                if (this[i].classList) this[i].classList.remove(...classes);
            }
            return this;
        }

        toggleClass(cls, state) {
            const classes = String(cls).trim().split(/\s+/).filter(Boolean);
            for (let i = 0; i < this.length; i++) {
                if (!this[i].classList) continue;
                for (const c of classes) {
                    if (state === undefined) this[i].classList.toggle(c);
                    else this[i].classList.toggle(c, Boolean(state));
                }
            }
            return this;
        }

        attr(name, value) {
            if (typeof name === 'object' && name !== null) {
                for (const [k, v] of Object.entries(name)) {
                    this.attr(k, v);
                }
                return this;
            }
            if (value === undefined) {
                const el = this[0];
                if (!el || !el.getAttribute) return undefined;
                const val = el.getAttribute(name);
                return val === null ? undefined : val;
            }
            for (let i = 0; i < this.length; i++) {
                if (value === null) this[i].removeAttribute(name);
                else this[i].setAttribute(name, String(value));
            }
            return this;
        }

        removeAttr(name) {
            for (let i = 0; i < this.length; i++) {
                this[i].removeAttribute(name);
            }
            return this;
        }

        prop(name, value) {
            if (typeof name === 'object' && name !== null) {
                for (const [k, v] of Object.entries(name)) {
                    this.prop(k, v);
                }
                return this;
            }
            if (value === undefined) {
                return this[0] ? this[0][name] : undefined;
            }
            for (let i = 0; i < this.length; i++) {
                this[i][name] = value;
            }
            return this;
        }

        data(key, value) {
            if (value === undefined) {
                const el = this[0];
                if (!el) return undefined;
                const store = dataStore.get(el);
                if (store && key in store) return store[key];
                const attrVal = el.getAttribute('data-' + key);
                return attrVal === null ? undefined : attrVal;
            }
            for (let i = 0; i < this.length; i++) {
                let store = dataStore.get(this[i]);
                if (!store) {
                    store = {};
                    dataStore.set(this[i], store);
                }
                store[key] = value;
            }
            return this;
        }

        val(value) {
            if (value === undefined) {
                const el = this[0];
                if (!el) return undefined;
                return el.value != null ? String(el.value) : '';
            }
            const str = String(value == null ? '' : value);
            for (let i = 0; i < this.length; i++) {
                const el = this[i];
                if (el.tagName && el.tagName.toLowerCase() === 'select') {
                    const options = Array.from(el.options || []);
                    for (const opt of options) {
                        opt.selected = opt.value === str;
                    }
                    el.value = str;
                } else {
                    el.value = str;
                }
            }
            return this;
        }

        text(value) {
            if (value === undefined) {
                return this.toArray().map((el) => el.textContent || '').join('');
            }
            const str = String(value == null ? '' : value);
            for (let i = 0; i < this.length; i++) {
                this[i].textContent = str;
            }
            return this;
        }

        html(value) {
            if (value === undefined) {
                return this[0] ? this[0].innerHTML : undefined;
            }
            const str = String(value == null ? '' : value);
            for (let i = 0; i < this.length; i++) {
                this[i].innerHTML = str;
            }
            return this;
        }

        empty() {
            for (let i = 0; i < this.length; i++) {
                while (this[i].firstChild) {
                    this[i].removeChild(this[i].firstChild);
                }
            }
            return this;
        }

        remove() {
            for (let i = 0; i < this.length; i++) {
                if (this[i].parentNode) {
                    this[i].parentNode.removeChild(this[i]);
                }
            }
            return this;
        }

        append(...items) {
            for (let i = 0; i < this.length; i++) {
                for (const item of items) {
                    const nodes = normalizeAppendable(item);
                    for (const n of nodes) {
                        this[i].appendChild(n);
                    }
                }
            }
            return this;
        }

        prepend(...items) {
            for (let i = 0; i < this.length; i++) {
                const first = this[i].firstChild;
                for (const item of items) {
                    const nodes = normalizeAppendable(item);
                    for (const n of nodes) {
                        this[i].insertBefore(n, first);
                    }
                }
            }
            return this;
        }

        after(...items) {
            for (let i = 0; i < this.length; i++) {
                const parent = this[i].parentNode;
                if (!parent) continue;
                const refNode = this[i].nextSibling;
                for (const item of items) {
                    const nodes = normalizeAppendable(item);
                    for (const n of nodes) {
                        parent.insertBefore(n, refNode);
                    }
                }
            }
            return this;
        }

        before(...items) {
            for (let i = 0; i < this.length; i++) {
                const parent = this[i].parentNode;
                if (!parent) continue;
                for (const item of items) {
                    const nodes = normalizeAppendable(item);
                    for (const n of nodes) {
                        parent.insertBefore(n, this[i]);
                    }
                }
            }
            return this;
        }

        css(propOrMap, value) {
            if (typeof propOrMap === 'string' && value === undefined) {
                const el = this[0];
                if (!el || !el.style) return '';
                return el.style[toCamelCase(propOrMap)] || '';
            }
            const pairs = typeof propOrMap === 'object' ? Object.entries(propOrMap) : [[propOrMap, value]];
            for (let i = 0; i < this.length; i++) {
                if (!this[i].style) continue;
                for (const [k, v] of pairs) {
                    this[i].style[toCamelCase(k)] = v == null ? '' : String(v);
                }
            }
            return this;
        }

        show() {
            for (let i = 0; i < this.length; i++) {
                if (this[i].style && this[i].style.display === 'none') {
                    this[i].style.display = '';
                }
            }
            return this;
        }

        hide() {
            for (let i = 0; i < this.length; i++) {
                if (this[i].style) {
                    this[i].style.display = 'none';
                }
            }
            return this;
        }

        toggle(state) {
            if (state !== undefined) {
                return state ? this.show() : this.hide();
            }
            for (let i = 0; i < this.length; i++) {
                const cur = this[i];
                if (!cur.style) continue;
                if (cur.style.display === 'none') cur.style.display = '';
                else cur.style.display = 'none';
            }
            return this;
        }

        on(events, selectorOrHandler, maybeHandler) {
            const eventNames = String(events).trim().split(/\s+/).filter(Boolean);
            const hasDelegation = typeof selectorOrHandler === 'string';
            const selector = hasDelegation ? selectorOrHandler : null;
            const handler = hasDelegation ? maybeHandler : selectorOrHandler;
            if (typeof handler !== 'function') return this;

            for (let i = 0; i < this.length; i++) {
                const map = getElEvents(this[i]);
                for (const ev of eventNames) {
                    const baseEv = ev.split('.')[0];
                    if (!map.has(baseEv)) map.set(baseEv, []);
                    map.get(baseEv).push({ selector, handler, ns: ev });
                }
            }
            return this;
        }

        off(events) {
            for (let i = 0; i < this.length; i++) {
                const map = eventStore.get(this[i]);
                if (!map) continue;
                if (!events) {
                    map.clear();
                    continue;
                }
                const eventNames = String(events).trim().split(/\s+/).filter(Boolean);
                for (const ev of eventNames) {
                    const baseEv = ev.split('.')[0];
                    map.delete(baseEv);
                }
            }
            return this;
        }

        trigger(eventName, extraArgs) {
            const ev = typeof eventName === 'string' ? eventName.split('.')[0] : eventName.type;
            for (let i = 0; i < this.length; i++) {
                dispatchJQueryEvent(this[i], ev, extraArgs);
            }
            return this;
        }

        click(handler) {
            if (typeof handler === 'function') return this.on('click', handler);
            return this.trigger('click');
        }

        change(handler) {
            if (typeof handler === 'function') return this.on('change', handler);
            return this.trigger('change');
        }

        focus() {
            if (this[0] && typeof this[0].focus === 'function') {
                this[0].focus();
            }
            return this;
        }

        scrollTop(val) {
            if (val === undefined) return this[0] ? this[0].scrollTop || 0 : 0;
            for (let i = 0; i < this.length; i++) {
                this[i].scrollTop = val;
            }
            return this;
        }

        [Symbol.iterator]() {
            let idx = 0;
            return {
                next: () => (idx < this.length ? { value: this[idx++], done: false } : { done: true })
            };
        }
    }

    function jQuery(arg, context) {
        if (typeof arg === 'function') {
            if (isReady) {
                arg(jQuery);
            } else {
                readyQueue.push(arg);
            }
            return new JQ([doc]);
        }
        if (!arg) return new JQ([]);
        if (arg instanceof JQ) return arg;
        if (typeof arg === 'string') {
            const trimmed = arg.trim();
            if (trimmed.startsWith('<')) {
                return new JQ(parseHtmlToNodes(doc, trimmed));
            }
            const root = context
                ? (context instanceof JQ ? context[0] : context)
                : doc;
            return new JQ(querySelectorAllWithPseudo(root, trimmed));
        }
        if (arg === win || arg === doc || (arg && typeof arg.nodeType === 'number')) {
            return new JQ([arg]);
        }
        if (typeof arg.length === 'number') {
            return new JQ(Array.from(arg));
        }
        return new JQ([]);
    }

    jQuery.trim = function (str) {
        return str == null ? '' : String(str).trim();
    };

    jQuery.isArray = Array.isArray;

    jQuery.each = function (obj, fn) {
        if (Array.isArray(obj) || (obj && typeof obj.length === 'number' && typeof obj !== 'string')) {
            for (let i = 0; i < obj.length; i++) {
                if (fn.call(obj[i], i, obj[i]) === false) break;
            }
        } else if (obj && typeof obj === 'object') {
            for (const key of Object.keys(obj)) {
                if (fn.call(obj[key], key, obj[key]) === false) break;
            }
        }
        return obj;
    };

    jQuery.map = function (arr, fn) {
        const res = [];
        for (let i = 0; i < arr.length; i++) {
            const v = fn(arr[i], i);
            if (v != null) res.push(v);
        }
        return res;
    };

    jQuery.extend = function (...args) {
        let deep = false;
        let idx = 0;
        if (typeof args[0] === 'boolean') {
            deep = args[0];
            idx = 1;
        }
        const target = args[idx] || {};
        for (let i = idx + 1; i < args.length; i++) {
            const src = args[i];
            if (!src || typeof src !== 'object') continue;
            for (const key of Object.keys(src)) {
                if (deep && src[key] && typeof src[key] === 'object' && !Array.isArray(src[key])) {
                    target[key] = jQuery.extend(true, target[key] || {}, src[key]);
                } else {
                    target[key] = src[key];
                }
            }
        }
        return target;
    };

    jQuery.fn = JQ.prototype;

    jQuery._flushReady = function () {
        isReady = true;
        while (readyQueue.length > 0) {
            const cb = readyQueue.shift();
            cb(jQuery);
        }
    };

    return jQuery;
}

/**
 * Simple fallback HTML renderer from wikitext `<ref>` tags when a fixture omits `parsedHtml`.
 * Generates realistic MediaWiki `.reflist > ol.references` HTML.
 * @param {string} title
 * @param {string} wikitext
 * @returns {string}
 */
function renderFallbackParsedHtml(title, wikitext) {
    const refs = [];
    const refRegex = /<ref\b([^>]*)>([\s\S]*?)<\/ref>/gi;
    let m;
    while ((m = refRegex.exec(wikitext || '')) !== null) {
        refs.push({ attrs: m[1] || '', content: m[2] || '' });
    }
    const lis = refs.map((r, idx) => {
        const urlMatch = r.content.match(/https?:\/\/[^\s\|\}<>"']+/);
        const linkHtml = urlMatch
            ? `<a class="external text" href="${escapeHtml(urlMatch[0])}">${escapeHtml(urlMatch[0])}</a> `
            : '';
        const textOnly = r.content.replace(/https?:\/\/[^\s\|\}<>"']+/g, '').trim();
        return `<li id="cite_note-${idx + 1}"><span class="mw-cite-backlink"><a href="#cite_ref-${idx + 1}">↑</a></span> <span class="reference-text">${linkHtml}${escapeHtml(textOnly)}</span></li>`;
    });
    return [
        '<div class="mw-parser-output">',
        `<p>${escapeHtml(title)}</p>`,
        '<div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
        `<div class="reflist"><ol class="references">${lis.join('')}</ol></div>`,
        '</div>'
    ].join('');
}

/**
 * Create an isolated, realistic MediaWiki + JSDOM E2E test environment.
 * @param {object} [options]
 */
function createMwEnv(options = {}) {
    const { JSDOM } = require('jsdom');

    const bundlePath = options.bundlePath || DEFAULT_BUNDLE_PATH;
    const url = options.url || 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef';
    const baseBodyHtml = options.bodyHtml || [
        '<div id="mw-navigation">',
        '  <div id="p-navigation"><ul></ul></div>',
        '  <div id="p-tb"><ul></ul></div>',
        '  <div id="p-cactions"><ul></ul></div>',
        '</div>',
        '<h1 id="firstHeading">Blank page</h1>',
        '<div id="mw-content-text"><div class="mw-parser-output"></div></div>'
    ].join('\n');

    const dom = new JSDOM(`<!DOCTYPE html><html><head><title>Wikipedia</title></head><body>${baseBodyHtml}</body></html>`, {
        url,
        runScripts: 'outside-only',
        pretendToBeVisual: true
    });

    const win = dom.window;
    const doc = win.document;

    // Polyfill CSS.escape if absent in JSDOM
    if (!win.CSS) win.CSS = {};
    if (typeof win.CSS.escape !== 'function') {
        win.CSS.escape = cssEscape;
    }

    const reloadState = { count: 0 };
    // Try spying on location.reload safely
    try {
        Object.defineProperty(win.location, 'reload', {
            configurable: true,
            writable: true,
            value: function () {
                reloadState.count++;
            }
        });
    } catch (_e) {
        // Fallback: JSDOM Location may be non-configurable; ignore
    }

    const clipboardWrites = [];
    if (options.clipboard === false) {
        try {
            Object.defineProperty(win.navigator, 'clipboard', {
                configurable: true,
                value: undefined
            });
        } catch (_e) {}
    } else {
        try {
            Object.defineProperty(win.navigator, 'clipboard', {
                configurable: true,
                value: {
                    writeText: async (text) => {
                        if (options.clipboardError) {
                            throw options.clipboardError;
                        }
                        clipboardWrites.push(String(text));
                    }
                }
            });
        } catch (_e) {}
    }

    // Track & optionally accelerate long UI timers (e.g. delaySec * 1000)
    const timers = [];
    const fastTimers = options.fastTimers !== false;
    const origSetTimeout = win.setTimeout.bind(win);
    win.setTimeout = function (fn, delayMs, ...args) {
        const ms = Number(delayMs) || 0;
        timers.push(ms);
        const actualMs = fastTimers && ms >= 200 ? 1 : ms;
        return origSetTimeout(fn, actualMs, ...args);
    };

    const $ = createJQueryShim(win, doc);
    win.jQuery = $;
    win.$ = $;

    // Virtual Wiki State
    const pages = new Map();
    const initialPages = options.pages || {};
    for (const [title, data] of Object.entries(initialPages)) {
        pages.set(title.replace(/_/g, ' '), {
            title: title.replace(/_/g, ' '),
            ns: data.ns != null ? data.ns : 0,
            revid: data.revid != null ? data.revid : 1001,
            timestamp: data.timestamp || '2026-11-26T10:00:00Z',
            wikitext: data.wikitext != null ? data.wikitext : '',
            parsedHtml: data.parsedHtml,
            categories: Array.isArray(data.categories) ? data.categories.slice() : [],
            missing: Boolean(data.missing),
            redirectTo: data.redirectTo || null
        });
    }

    function resolvePage(rawTitle) {
        const clean = String(rawTitle || '').replace(/_/g, ' ').trim();
        let entry = pages.get(clean);
        let hops = 0;
        while (entry && entry.redirectTo && hops < 5) {
            entry = pages.get(entry.redirectTo.replace(/_/g, ' ').trim());
            hops++;
        }
        return { requested: clean, entry: entry || null };
    }

    const configMap = Object.assign({
        wgNamespaceNumber: -1,
        wgAction: 'view',
        wgPageName: 'Special:BlankPage/DupRef',
        wgTitle: 'BlankPage/DupRef',
        wgCanonicalSpecialPageName: 'Blankpage',
        wgDiffNewId: null,
        wgDiffOldId: null,
        wgUserName: 'TestUser',
        wgCategories: []
    }, options.config || {});

    const apiInstances = [];
    const apiCalls = [];
    const edits = [];
    const notifications = [];
    const portlets = [];
    const addedCss = [];
    const loadedModules = [];
    const listOverrides = options.lists || {};

    function normalizeProp(prop) {
        if (!prop) return [];
        if (Array.isArray(prop)) return prop;
        return String(prop).split('|').filter(Boolean);
    }

    async function handleApiRequest(method, tokenType, params, instanceOptions, ajaxOpts) {
        const callIndex = apiCalls.length;
        const headers = Object.assign(
            {},
            (instanceOptions && instanceOptions.ajax && instanceOptions.ajax.headers) || {},
            (ajaxOpts && ajaxOpts.headers) || {}
        );
        const record = {
            method,
            tokenType: tokenType || null,
            params: Object.assign({}, params),
            instanceOptions: instanceOptions || null,
            headers
        };
        apiCalls.push(record);

        if (options.apiDelayMs) {
            await new Promise((r) => origSetTimeout(r, options.apiDelayMs));
        }

        if (typeof options.apiFault === 'function') {
            const fault = await options.apiFault(method, params, callIndex, record);
            if (fault) {
                if (fault instanceof Error || typeof fault === 'string' || typeof fault === 'object') {
                    throw fault;
                }
            }
        }

        const action = params.action;

        if (action === 'query') {
            // 1. Page query by titles
            if (params.titles !== undefined) {
                const titleList = Array.isArray(params.titles)
                    ? params.titles
                    : String(params.titles).split('|').filter(Boolean);
                const props = normalizeProp(params.prop);
                const resultPages = titleList.map((rawT, idx) => {
                    const { requested, entry } = resolvePage(rawT);
                    if (!entry || entry.missing) {
                        return { pageid: undefined, ns: 0, title: requested, missing: true };
                    }
                    const pageObj = {
                        pageid: 5000 + idx,
                        ns: entry.ns,
                        title: entry.title
                    };
                    if (props.includes('revisions')) {
                        pageObj.revisions = [{
                            revid: entry.revid,
                            timestamp: entry.timestamp,
                            slots: { main: { content: entry.wikitext } }
                        }];
                    }
                    if (props.includes('categories')) {
                        let cats = entry.categories.map((c) => (c.startsWith('श्रेणी:') ? c : `श्रेणी:${c}`));
                        if (params.clcategories) {
                            const filterCats = Array.isArray(params.clcategories)
                                ? params.clcategories
                                : String(params.clcategories).split('|');
                            cats = cats.filter((c) => filterCats.includes(c));
                        }
                        pageObj.categories = cats.map((c) => ({ ns: 14, title: c }));
                    }
                    return pageObj;
                });
                return { batchcomplete: true, query: { pages: resultPages } };
            }

            // 2. List queries
            const listType = params.list;
            if (listType) {
                const sourceList = Array.isArray(listOverrides[listType])
                    ? listOverrides[listType].slice()
                    : Array.from(pages.values()).filter((p) => !p.missing);

                let items = sourceList.map((p) => (typeof p === 'string' ? { title: p, ns: 0 } : p));

                if (listType === 'allpages') {
                    const nsFilter = params.apnamespace != null ? Number(params.apnamespace) : null;
                    if (nsFilter !== null && !Number.isNaN(nsFilter)) {
                        items = items.filter((p) => (p.ns != null ? p.ns === nsFilter : true));
                    }
                    if (params.apprefix) {
                        items = items.filter((p) => p.title.startsWith(params.apprefix));
                    }
                    items.sort((a, b) => a.title.localeCompare(b.title));
                    const limit = Number(params.aplimit) || 50;
                    const offset = params.apcontinue ? Number(params.apcontinue) || 0 : 0;
                    const slice = items.slice(offset, offset + limit);
                    const resp = { query: { allpages: slice.map((p) => ({ pageid: 1, ns: p.ns || 0, title: p.title })) } };
                    if (offset + limit < items.length) {
                        resp.continue = { apcontinue: String(offset + limit), continue: '-||' };
                    }
                    return resp;
                }

                if (listType === 'categorymembers') {
                    const limit = Number(params.cmlimit) || 50;
                    const offset = params.cmcontinue ? Number(params.cmcontinue) || 0 : 0;
                    let filtered = items;
                    if (!listOverrides.categorymembers && params.cmtitle) {
                        const bareCat = String(params.cmtitle).replace(/^श्रेणी:|^Category:/i, '').replace(/_/g, ' ');
                        filtered = filtered.filter((p) =>
                            Array.isArray(p.categories) && p.categories.some((c) => c.replace(/^श्रेणी:/, '').replace(/_/g, ' ') === bareCat)
                        );
                    }
                    const slice = filtered.slice(offset, offset + limit);
                    const resp = { query: { categorymembers: slice.map((p) => ({ pageid: 1, ns: p.ns || 0, title: p.title })) } };
                    if (offset + limit < filtered.length) {
                        resp.continue = { cmcontinue: String(offset + limit), continue: '-||' };
                    }
                    return resp;
                }

                if (listType === 'embeddedin') {
                    const limit = Number(params.eilimit) || 50;
                    const offset = params.eicontinue ? Number(params.eicontinue) || 0 : 0;
                    const slice = items.slice(offset, offset + limit);
                    const resp = { query: { embeddedin: slice.map((p) => ({ pageid: 1, ns: p.ns || 0, title: p.title })) } };
                    if (offset + limit < items.length) {
                        resp.continue = { eicontinue: String(offset + limit), continue: '-||' };
                    }
                    return resp;
                }

                if (listType === 'backlinks') {
                    const limit = Number(params.bllimit) || 50;
                    const offset = params.blcontinue ? Number(params.blcontinue) || 0 : 0;
                    const slice = items.slice(offset, offset + limit);
                    const resp = { query: { backlinks: slice.map((p) => ({ pageid: 1, ns: p.ns || 0, title: p.title })) } };
                    if (offset + limit < items.length) {
                        resp.continue = { blcontinue: String(offset + limit), continue: '-||' };
                    }
                    return resp;
                }

                if (listType === 'usercontribs') {
                    const limit = Number(params.uclimit) || 50;
                    const offset = params.uccontinue ? Number(params.uccontinue) || 0 : 0;
                    const slice = items.slice(offset, offset + limit);
                    const resp = { query: { usercontribs: slice.map((p) => ({ pageid: 1, ns: p.ns || 0, title: p.title, user: params.ucuser })) } };
                    if (offset + limit < items.length) {
                        resp.continue = { uccontinue: String(offset + limit), continue: '-||' };
                    }
                    return resp;
                }

                if (listType === 'random') {
                    const limit = Number(params.rnlimit) || 50;
                    const slice = items.slice(0, limit);
                    return { query: { random: slice.map((p, i) => ({ id: i + 1, ns: p.ns || 0, title: p.title })) } };
                }
            }
        }

        if (action === 'parse') {
            const { requested, entry } = resolvePage(params.page);
            if (!entry || entry.missing) {
                throw { error: { code: 'missingtitle', info: `The page you specified doesn't exist: ${requested}` } };
            }
            const html = entry.parsedHtml != null ? entry.parsedHtml : renderFallbackParsedHtml(entry.title, entry.wikitext);
            const cats = entry.categories.map((c) => ({
                sortkey: '',
                category: c.replace(/^श्रेणी:/, '').replace(/ /g, '_')
            }));
            return {
                parse: {
                    title: entry.title,
                    pageid: 5001,
                    text: html,
                    categories: cats
                }
            };
        }

        if (action === 'compare') {
            const fromTitle = params.fromtitle || '';
            const toText = params['totext-main'] || '';
            if (typeof options.onCompare === 'function') {
                return options.onCompare(params);
            }
            return {
                compare: {
                    body: `<tr><td class="diff-marker">-</td><td class="diff-deletedline"><div>${escapeHtml(fromTitle)}</div></td><td class="diff-marker">+</td><td class="diff-addedline"><div>${escapeHtml(toText.slice(0, 120))}</div></td></tr>`
                }
            };
        }

        if (action === 'edit') {
            if (options.editResponseOverride) {
                return options.editResponseOverride;
            }
            const titleClean = String(params.title || '').replace(/_/g, ' ').trim();
            const existing = pages.get(titleClean);
            const newRev = (existing ? existing.revid : 1000) + 1;
            const newEntry = {
                title: titleClean,
                ns: existing ? existing.ns : 0,
                revid: newRev,
                timestamp: '2026-11-26T12:00:00Z',
                wikitext: params.text,
                parsedHtml: existing ? existing.parsedHtml : undefined,
                categories: existing ? existing.categories.slice() : [],
                missing: false,
                redirectTo: null
            };
            pages.set(titleClean, newEntry);
            edits.push({
                title: titleClean,
                text: params.text,
                summary: params.summary,
                baserevid: params.baserevid,
                basetimestamp: params.basetimestamp,
                minor: params.minor
            });
            return {
                edit: {
                    result: 'Success',
                    pageid: 5001,
                    title: titleClean,
                    oldrevid: existing ? existing.revid : 0,
                    newrevid: newRev
                }
            };
        }

        return {};
    }

    class MockMwApi {
        constructor(instanceOptions) {
            this.options = instanceOptions || {};
            apiInstances.push(this.options);
        }
        get(params, ajaxOpts) {
            return handleApiRequest('GET', null, params, this.options, ajaxOpts);
        }
        post(params, ajaxOpts) {
            return handleApiRequest('POST', null, params, this.options, ajaxOpts);
        }
        postWithToken(tokenType, params, ajaxOpts) {
            return handleApiRequest('POST', tokenType, params, this.options, ajaxOpts);
        }
        ajax(params, ajaxOpts) {
            return handleApiRequest('AJAX', null, params, this.options, ajaxOpts);
        }
    }

    const mw = {
        config: {
            get(key) {
                if (key === undefined) return Object.assign({}, configMap);
                return Object.prototype.hasOwnProperty.call(configMap, key) ? configMap[key] : null;
            },
            set(key, val) {
                configMap[key] = val;
            }
        },
        loader: {
            using(deps, callback) {
                if (typeof callback === 'function') {
                    callback();
                }
                return Promise.resolve();
            },
            load(modName) {
                loadedModules.push(modName);
            }
        },
        util: {
            getUrl(pageName, params) {
                const encoded = encodeURIComponent(String(pageName || '').replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':');
                let base = `https://hi.wikipedia.org/wiki/${encoded}`;
                if (params && Object.keys(params).length > 0) {
                    const qs = new URLSearchParams();
                    for (const [k, v] of Object.entries(params)) {
                        if (v !== undefined && v !== null) qs.set(k, String(v));
                    }
                    base += '?' + qs.toString();
                }
                return base;
            },
            getParamValue(param, targetUrl) {
                try {
                    const u = new URL(targetUrl || win.location.href);
                    const val = u.searchParams.get(param);
                    return val === null ? null : val;
                } catch (_e) {
                    return null;
                }
            },
            addPortletLink(portletId, href, text, id, tooltip) {
                const container = doc.getElementById(portletId);
                if (!container) return null;
                let ul = container.querySelector('ul');
                if (!ul) {
                    ul = doc.createElement('ul');
                    container.appendChild(ul);
                }
                const li = doc.createElement('li');
                if (id) li.id = id;
                const a = doc.createElement('a');
                a.href = href || '#';
                a.textContent = text || '';
                if (tooltip) a.title = tooltip;
                li.appendChild(a);
                ul.appendChild(li);
                portlets.push({ portletId, href, text, id, tooltip });
                return li;
            },
            addCSS(cssText) {
                const style = doc.createElement('style');
                style.textContent = cssText;
                doc.head.appendChild(style);
                addedCss.push(cssText);
                return style;
            }
        },
        html: {
            escape: escapeHtml
        },
        notify(message, opts) {
            notifications.push({ message, options: opts || {} });
            return Promise.resolve();
        },
        Api: MockMwApi
    };

    win.mw = mw;

    let booted = false;

    function boot() {
        if (!fs.existsSync(bundlePath)) {
            throw new Error(
                `DupRefFixer bundle not found at "${bundlePath}". ` +
                `Run "npm run build" to generate dist/DupRefFixer.js before running E2E tests.`
            );
        }
        const code = fs.readFileSync(bundlePath, 'utf8');
        const vmContext = dom.getInternalVMContext();
        vm.runInContext(code, vmContext, { filename: bundlePath });
        $._flushReady();
        booted = true;
    }

    async function flush(ticks = 5) {
        for (let i = 0; i < ticks; i++) {
            await new Promise((r) => setTimeout(r, 0));
        }
    }

    async function waitFor(predicate, timeoutMs = 15000) {
        const start = performance.now();
        while (performance.now() - start < timeoutMs) {
            if (predicate()) return;
            await new Promise((r) => setTimeout(r, 5));
        }
        if (predicate()) return;
        throw new Error('Timed out waiting for E2E condition after ' + timeoutMs + 'ms');
    }

    function destroy() {
        dom.window.close();
    }

    return {
        dom,
        window: win,
        document: doc,
        $: $,
        mw,
        pages,
        apiInstances,
        apiCalls,
        edits,
        notifications,
        portlets,
        addedCss,
        loadedModules,
        clipboardWrites,
        reloadState,
        timers,
        isBooted: () => booted,
        boot,
        flush,
        waitFor,
        destroy
    };
}

module.exports = {
    DEFAULT_BUNDLE_PATH,
    cssEscape,
    escapeHtml,
    createMwEnv
};
