'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const {
    MODULE_ORDER,
    stripModuleForBundle,
    validateBundleString
} = require('../../scripts/build');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const BUNDLE_PATH = path.join(ROOT_DIR, 'dist', 'DupRefFixer.js');

function createBundleJQuery(doc) {
    const readyQueue = [];

    function querySelectorAllSafe(root, selector) {
        if (selector === 'ol.references > li') {
            return Array.from(root.querySelectorAll('ol.references > li'));
        }
        const hasVisible = selector.includes(':visible');
        const hasChecked = selector.includes(':checked');
        let clean = selector
            .replace(/:visible/g, '')
            .replace(/:checked/g, '')
            .replace(/:disabled/g, '[disabled]');
        clean = clean.replace(/,\s*$/g, '').trim();
        if (!clean) return [];
        let list = Array.from(root.querySelectorAll(clean));
        if (hasVisible) {
            list = list.filter((el) => el.style.display !== 'none');
        }
        if (hasChecked) {
            list = list.filter((el) => Boolean(el.checked));
        }
        return list;
    }

    function wrap(input) {
        let els = [];
        if (!input) {
            els = [];
        } else if (typeof input === 'function') {
            readyQueue.push(input);
            return;
        } else if (typeof input === 'string') {
            const trimmed = input.trim();
            if (trimmed.charAt(0) === '<') {
                const tpl = doc.createElement('template');
                tpl.innerHTML = trimmed;
                els = Array.from(tpl.content.childNodes).filter((n) => n.nodeType === 1);
            } else {
                els = querySelectorAllSafe(doc, trimmed);
            }
        } else if (input._isJq) {
            return input;
        } else if (Array.isArray(input)) {
            els = input.filter(Boolean);
        } else if (input.nodeType) {
            els = [input];
        }

        const api = {
            _isJq: true,
            length: els.length,
            0: els[0],
            html(val) {
                if (val === undefined) return els[0] ? els[0].innerHTML : '';
                els.forEach((el) => { el.innerHTML = val; });
                return api;
            },
            text(val) {
                if (val === undefined) return els[0] ? els[0].textContent : '';
                els.forEach((el) => { el.textContent = val; });
                return api;
            },
            val(val) {
                if (val === undefined) return els[0] ? els[0].value : '';
                els.forEach((el) => { el.value = val; });
                return api;
            },
            attr(name, val) {
                if (val === undefined) return els[0] ? els[0].getAttribute(name) : undefined;
                els.forEach((el) => el.setAttribute(name, val));
                return api;
            },
            prop(name, val) {
                if (val === undefined) return els[0] ? Boolean(els[0][name]) : false;
                els.forEach((el) => { el[name] = val; });
                return api;
            },
            scrollTop(v) {
                if (v === undefined) return els[0] ? (els[0].scrollTop || 0) : 0;
                els.forEach((el) => { el.scrollTop = v; });
                return api;
            },
            css(propOrObj, val) {
                els.forEach((el) => {
                    if (typeof propOrObj === 'string') {
                        el.style[propOrObj] = val;
                    } else if (propOrObj && typeof propOrObj === 'object') {
                        Object.assign(el.style, propOrObj);
                    }
                });
                return api;
            },
            show() {
                els.forEach((el) => { el.style.display = ''; });
                return api;
            },
            hide() {
                els.forEach((el) => { el.style.display = 'none'; });
                return api;
            },
            toggle(flag) {
                els.forEach((el) => {
                    const showIt = flag === undefined ? el.style.display === 'none' : Boolean(flag);
                    el.style.display = showIt ? '' : 'none';
                });
                return api;
            },
            addClass(cls) {
                const parts = String(cls).split(/\s+/).filter(Boolean);
                els.forEach((el) => parts.forEach((c) => el.classList.add(c)));
                return api;
            },
            removeClass(cls) {
                const parts = String(cls).split(/\s+/).filter(Boolean);
                els.forEach((el) => parts.forEach((c) => el.classList.remove(c)));
                return api;
            },
            hasClass(cls) {
                return els[0] ? els[0].classList.contains(cls) : false;
            },
            is(sel) {
                if (!els[0]) return false;
                if (sel === ':visible') return els[0].style.display !== 'none';
                if (sel === ':checked') return Boolean(els[0].checked);
                if (sel === ':disabled') return Boolean(els[0].disabled);
                return els[0].matches(sel);
            },
            find(sel) {
                const found = [];
                els.forEach((el) => {
                    found.push(...querySelectorAllSafe(el, sel));
                });
                return wrap(found);
            },
            filter(fn) {
                return wrap(els.filter((el, idx) => (typeof fn === 'function' ? fn.call(el, idx, el) : el.matches(fn))));
            },
            closest(sel) {
                const found = els.map((el) => el.closest(sel)).filter(Boolean);
                return wrap(found);
            },
            prev(sel) {
                const found = [];
                els.forEach((el) => {
                    if (el.previousElementSibling && (!sel || el.previousElementSibling.matches(sel))) {
                        found.push(el.previousElementSibling);
                    }
                });
                return wrap(found);
            },
            next(sel) {
                const found = [];
                els.forEach((el) => {
                    if (el.nextElementSibling && (!sel || el.nextElementSibling.matches(sel))) {
                        found.push(el.nextElementSibling);
                    }
                });
                return wrap(found);
            },
            append(...args) {
                args.forEach((child) => {
                    const nodes = wrap(child);
                    els.forEach((el) => {
                        nodes.each((_, node) => el.appendChild(node));
                    });
                });
                return api;
            },
            prepend(child) {
                const nodes = wrap(child);
                els.forEach((el) => {
                    nodes.each((_, node) => el.insertBefore(node, el.firstChild));
                });
                return api;
            },
            before(sibling) {
                const nodes = wrap(sibling);
                els.forEach((el) => {
                    if (el.parentNode) {
                        nodes.each((_, node) => el.parentNode.insertBefore(node, el));
                    }
                });
                return api;
            },
            after(sibling) {
                const nodes = wrap(sibling);
                els.forEach((el) => {
                    if (el.parentNode) {
                        nodes.each((_, node) => el.parentNode.insertBefore(node, el.nextSibling));
                    }
                });
                return api;
            },
            empty() {
                els.forEach((el) => { el.innerHTML = ''; });
                return api;
            },
            remove() {
                els.forEach((el) => {
                    if (el.parentNode) el.parentNode.removeChild(el);
                });
                return api;
            },
            each(fn) {
                els.forEach((el, idx) => fn.call(el, idx, el));
                return api;
            },
            on(events, selectorOrHandler, maybeHandler) {
                const eventNames = String(events).split(/\s+/).filter(Boolean);
                const delegated = typeof selectorOrHandler === 'string';
                const handler = delegated ? maybeHandler : selectorOrHandler;
                els.forEach((el) => {
                    eventNames.forEach((evName) => {
                        el.addEventListener(evName, function (ev) {
                            if (!delegated) {
                                handler.call(el, ev);
                                return;
                            }
                            const matched = ev.target && ev.target.closest ? ev.target.closest(selectorOrHandler) : null;
                            if (matched && el.contains(matched)) {
                                handler.call(matched, ev);
                            }
                        });
                    });
                });
                return api;
            },
            trigger(evName) {
                els.forEach((el) => {
                    el.dispatchEvent(new doc.defaultView.Event(evName, { bubbles: true }));
                });
                return api;
            },
            get(idx) {
                return idx === undefined ? els : els[idx];
            },
            eq(idx) {
                return wrap(els[idx] ? [els[idx]] : []);
            },
            first() {
                return wrap(els[0] ? [els[0]] : []);
            }
        };
        return api;
    }

    wrap._flushReady = function () {
        while (readyQueue.length > 0) {
            const fn = readyQueue.shift();
            fn(wrap);
        }
    };
    wrap.trim = (s) => String(s == null ? '' : s).trim();
    return wrap;
}

function createBundleVmEnv({ url, config, bodyHtml }) {
    const dom = new JSDOM(
        `<!DOCTYPE html><html><head></head><body>
            <div id="p-navigation"><ul></ul></div>
            <div id="p-tb"><ul></ul></div>
            <div id="p-cactions"><ul></ul></div>
            <h1 id="firstHeading"></h1>
            <div id="mw-content-text">${bodyHtml || ''}</div>
        </body></html>`,
        { url, runScripts: 'outside-only' }
    );

    const win = dom.window;
    const doc = win.document;
    if (!win.CSS) win.CSS = {};
    if (typeof win.CSS.escape !== 'function') {
        win.CSS.escape = (val) => String(val).replace(/([^\w-])/g, '\\$1');
    }

    const $ = createBundleJQuery(doc);
    win.$ = $;
    win.jQuery = $;

    const portlets = [];
    const notifications = [];
    const apiCalls = [];

    class MockApi {
        constructor(opts) {
            this.opts = opts || {};
        }
        get(params) {
            apiCalls.push({ method: 'GET', opts: this.opts, params });
            return Promise.resolve({ query: { pages: {} } });
        }
        post(params) {
            apiCalls.push({ method: 'POST', opts: this.opts, params });
            return Promise.resolve({});
        }
        postWithToken(tokenType, params) {
            apiCalls.push({ method: 'POST_TOKEN', tokenType, opts: this.opts, params });
            return Promise.resolve({ edit: { result: 'Success' } });
        }
    }

    const mw = {
        config: {
            get(key) {
                return Object.prototype.hasOwnProperty.call(config, key) ? config[key] : null;
            }
        },
        loader: {
            using(_deps, cb) {
                if (typeof cb === 'function') cb();
                return Promise.resolve();
            }
        },
        util: {
            getUrl(title, params) {
                let u = `https://hi.wikipedia.org/wiki/${encodeURIComponent(String(title || '').replace(/ /g, '_'))}`;
                if (params && Object.keys(params).length > 0) {
                    u += '?' + new URLSearchParams(params).toString();
                }
                return u;
            },
            getParamValue(name) {
                try {
                    return new URL(win.location.href).searchParams.get(name);
                } catch (_e) {
                    return null;
                }
            },
            addPortletLink(portletId, href, text, id, tooltip) {
                const ul = doc.querySelector(`#${portletId} ul`);
                if (!ul) return null;
                const li = doc.createElement('li');
                li.id = id || '';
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
                return style;
            }
        },
        html: {
            escape(str) {
                return String(str == null ? '' : str)
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;')
                    .replace(/'/g, '&#039;');
            }
        },
        notify(msg, opts) {
            notifications.push({ msg, opts });
        },
        Api: MockApi
    };

    win.mw = mw;

    const code = fs.readFileSync(BUNDLE_PATH, 'utf8');
    const vmContext = dom.getInternalVMContext();
    vm.runInContext(code, vmContext, { filename: BUNDLE_PATH });
    $._flushReady();

    return { dom, win, doc, $, mw, portlets, notifications, apiCalls };
}

test('dist/DupRefFixer.js exists, preserves // <nowiki>...// </nowiki>, has zero require/module.exports leaks, and passes vm.Script', () => {
    assert.equal(fs.existsSync(BUNDLE_PATH), true, 'dist/DupRefFixer.js must exist');
    const code = fs.readFileSync(BUNDLE_PATH, 'utf8');
    assert.ok(code.length > 10000, 'dist/DupRefFixer.js should contain full bundled code');

    const trimmed = code.trim();
    assert.equal(trimmed.startsWith('// <nowiki>\n'), true, 'Bundle must start with // <nowiki>');
    assert.equal(trimmed.endsWith('\n// </nowiki>'), true, 'Bundle must end with // </nowiki>');
    assert.equal(code.includes('require('), false, 'Bundle must contain zero occurrences of require(');
    assert.equal(code.includes('module.exports'), false, 'Bundle must contain zero occurrences of module.exports');
    assert.equal(code.includes('@bundle-ignore'), false, 'Bundle must contain zero leftover @bundle-ignore markers');

    let lastPos = -1;
    for (const modPath of MODULE_ORDER) {
        const marker = `// === Module: ${modPath} ===`;
        const idx = code.indexOf(marker);
        assert.ok(idx > lastPos, `Expected module marker "${marker}" in topological order`);
        lastPos = idx;
    }

    assert.doesNotThrow(() => new vm.Script(code, { filename: BUNDLE_PATH }));
});

test('scripts/build.js helpers reject unbalanced @bundle-ignore markers and forbidden leaks', () => {
    assert.throws(
        () => stripModuleForBundle('// @bundle-ignore-start\nconst x = 1;\n', 'broken.js'),
        /Unbalanced @bundle-ignore markers/
    );

    assert.throws(
        () => validateBundleString('(function(){})();\n// </nowiki>'),
        /first line must be "\/\/ <nowiki>"/
    );

    assert.throws(
        () => validateBundleString('// <nowiki>\n(function(){})();'),
        /last line must be "\/\/ <\/nowiki>"/
    );

    assert.throws(
        () => validateBundleString('// <nowiki>\nconst a = require("x");\n// </nowiki>'),
        /require\(/
    );

    assert.throws(
        () => validateBundleString('// <nowiki>\nmodule.exports = {};\n// </nowiki>'),
        /module\.exports/
    );
});

test('dist/DupRefFixer.js executes cleanly in JSDOM vm context for Special:BlankPage/DupRef', () => {
    const env = createBundleVmEnv({
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef',
        config: {
            wgNamespaceNumber: -1,
            wgAction: 'view',
            wgPageName: 'विशेष:खाली_पृष्ठ/DupRef',
            wgTitle: 'खाली पृष्ठ/DupRef',
            wgCanonicalSpecialPageName: 'Blankpage',
            wgUserName: 'TestUser'
        }
    });

    assert.ok(env.doc.getElementById('t-dupref-manager'), 'Toolbar portlet link should be added');
    assert.ok(env.doc.getElementById('n-dupref-manager'), 'Navigation portlet link should be added');
    assert.ok(env.doc.getElementById('drm-tabs'), '#drm-tabs should be rendered');
    assert.ok(env.doc.getElementById('drm-input-a'), '#drm-input-a should be rendered');
    assert.ok(env.doc.getElementById('drm-input-b'), '#drm-input-b should be rendered');
    assert.ok(env.doc.getElementById('drm-clean-btn'), '#drm-clean-btn should be rendered');
    assert.ok(env.doc.getElementById('drm-min-sim'), '#drm-min-sim should be rendered');
    assert.ok(env.doc.getElementById('drm-prefilter-btn'), '#drm-prefilter-btn should be rendered');
    assert.ok(env.doc.getElementById('drm-scan-start-btn'), '#drm-scan-start-btn should be rendered');
    assert.ok(env.doc.getElementById('drm-fix-start-btn'), '#drm-fix-start-btn should be rendered');
    assert.ok(env.doc.getElementById('drm-results-tbody'), '#drm-results-tbody should be rendered');
});

test('dist/DupRefFixer.js executes cleanly in JSDOM vm context for Special:BlankPage/RefResolver with targetpage', () => {
    const env = createBundleVmEnv({
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/RefResolver?targetpage=1857%20%E0%A4%95%E0%A4%BE%20%E0%A4%B8%E0%A4%82%E0%A4%97%E0%A5%8D%E0%A4%B0%E0%A4%BE%E0%A4%AE',
        config: {
            wgNamespaceNumber: -1,
            wgAction: 'view',
            wgPageName: 'Special:BlankPage/RefResolver',
            wgTitle: 'BlankPage/RefResolver',
            wgCanonicalSpecialPageName: 'Blankpage',
            wgUserName: 'TestUser'
        }
    });

    const inputA = env.doc.getElementById('drm-input-a');
    assert.ok(inputA, '#drm-input-a should be rendered');
    assert.equal(inputA.value, '1857 का संग्राम');
    const fixStartBtn = env.doc.getElementById('drm-fix-start-btn');
    assert.ok(fixStartBtn, '#drm-fix-start-btn should exist');
    assert.notEqual(fixStartBtn.style.display, 'none', 'Fix mode should be active for RefResolver');
});

test('dist/DupRefFixer.js executes cleanly in JSDOM vm context for on-page article view', async () => {
    const env = createBundleVmEnv({
        url: 'https://hi.wikipedia.org/wiki/%E0%A4%AD%E0%A4%BE%E0%A4%B0%E0%A4%A4',
        config: {
            wgNamespaceNumber: 0,
            wgAction: 'view',
            wgPageName: 'भारत',
            wgTitle: 'भारत',
            wgUserName: 'TestUser',
            wgCategories: []
        },
        bodyHtml: `
            <div class="mw-parser-output">
                <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
                <div class="reflist">
                    <ol class="references">
                        <li id="cite_note-1">
                            <span class="mw-cite-backlink"><a href="#cite_ref-1">↑</a></span>
                            <span class="reference-text">समाचार रिपोर्ट, <a rel="nofollow" class="external text" href="https://example.org/dup-story">मुख्य लेख</a>, अभिगमन तिथि 10 जनवरी 2024।</span>
                        </li>
                        <li id="cite_note-2">
                            <span class="mw-cite-backlink"><a href="#cite_ref-2">↑</a></span>
                            <span class="reference-text">समाचार रिपोर्ट, <a rel="nofollow" class="external text" href="https://www.example.org/dup-story/">मुख्य लेख</a>, अभिगमन तिथि 10 जनवरी 2024।</span>
                        </li>
                    </ol>
                </div>
            </div>
        `
    });

    await new Promise((r) => setTimeout(r, 20));

    assert.ok(env.doc.getElementById('t-dupref-fix-current'), 'Article toolbar fix link should be added');
    assert.ok(env.doc.getElementById('ca-dupref-fix-current'), 'Article cactions fix link should be added');
    const table = env.doc.querySelector('.duplicate-references-table');
    assert.ok(table, 'On-page checker should inject .duplicate-references-table above .reflist');
    assert.match(table.textContent, /https:\/\/example\.org\/dup-story/);
});

test('dist/DupRefFixer.js executes canonical selection, metadata enrichment, and purple shift-up visual diff in JSDOM VM', async () => {
    const env = createBundleVmEnv({
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef?mode=fix',
        config: {
            wgNamespaceNumber: -1,
            wgAction: 'view',
            wgPageName: 'Special:BlankPage/DupRef',
            wgTitle: 'BlankPage/DupRef',
            wgCanonicalSpecialPageName: 'Blankpage',
            wgUserName: 'TestUser'
        }
    });

    const wikitext = [
        'तथ्य १<ref name="auto_1">https://vm.example.org/news</ref>',
        'तथ्य २<ref>{{cite web|url=https://vm.example.org/other|title=अन्य}}</ref>',
        'तथ्य ३<ref name="VM_Main">{{समाचार सन्दर्भ|यूआरएल=https://vm.example.org/news|शीर्षक=प्रमुख समाचार|लेखक=अजय|पत्रिका=दैनिक पत्रिका|भाषा=hi}}</ref>',
        'तथ्य ४<ref>{{cite web|url=https://vm.example.org/news|title=प्रमुख समाचार|archive-url=https://web.archive.org/web/2025/https://vm.example.org/news|date=2025-02-01}}</ref>',
        'तथ्य ५<ref>{{cite web|url=https://vm.example.org/tail|title=अंतिम}}</ref>',
        '== सन्दर्भ ==',
        '{{Reflist}}'
    ].join('\n');

    const edits = [];
    let origGet = env.mw.Api.prototype.get;
    env.mw.Api.prototype.get = function (params) {
        env.apiCalls.push({ method: 'GET', opts: this.opts, params });
        if (params.action === 'query' && params.prop === 'revisions') {
            return Promise.resolve({
                query: {
                    pages: [{
                        title: 'VM Canonical Test',
                        revisions: [{
                            revid: 777,
                            timestamp: '2026-11-29T01:00:00Z',
                            slots: { main: { content: wikitext } }
                        }]
                    }]
                }
            });
        }
        return origGet.call(this, params);
    };
    env.mw.Api.prototype.post = function (params) {
        env.apiCalls.push({ method: 'POST', opts: this.opts, params });
        if (params.action === 'parse') {
            const isNew = String(params.text || '').includes('VM_Main" />');
            const html = isNew
                ? '<div class="mw-parser-output"><p>क<sup class="reference">[1]</sup> ख<sup class="reference">[2]</sup></p><p>ग<sup class="reference">[1]</sup> घ<sup class="reference">[1]</sup></p><p>ङ<sup class="reference">[3]</sup></p><ol class="references"><li>प्रमुख समाचार</li><li>अन्य</li><li>अंतिम</li></ol></div>'
                : '<div class="mw-parser-output"><p>क<sup class="reference">[1]</sup> ख<sup class="reference">[2]</sup></p><p>ग<sup class="reference">[3]</sup> घ<sup class="reference">[4]</sup></p><p>ङ<sup class="reference">[5]</sup></p><ol class="references"><li>https://vm.example.org/news</li><li>अन्य</li><li>प्रमुख समाचार</li><li>प्रमुख समाचार पुरालेख</li><li>अंतिम</li></ol></div>';
            return Promise.resolve({ parse: { text: html } });
        }
        return Promise.resolve({});
    };
    env.mw.Api.prototype.postWithToken = function (tok, params) {
        edits.push(params);
        return Promise.resolve({ edit: { result: 'Success' } });
    };

    env.$('#drm-input-a').val('VM Canonical Test');
    env.$('#drm-fix-op-mode').val('review');
    env.$('#drm-fix-start-btn').trigger('click');
    await new Promise((r) => setTimeout(r, 40));

    assert.ok(env.doc.querySelector('.drm-canonical-badge'), 'Bundled UI should indicate canonical selection');
    assert.ok(env.doc.querySelector('.drm-enriched-badge'), 'Bundled UI should show enriched fields');

    env.$('.drm-visual-preview-btn').trigger('click');
    await new Promise((r) => setTimeout(r, 40));

    const shiftedInline = env.doc.querySelector('.drm-vdiff-inline-shifted');
    assert.ok(shiftedInline, 'Bundled visual diff must render purple ^[3] shift-up badge');
    assert.equal(shiftedInline.textContent, '^[3]');
    assert.equal(shiftedInline.getAttribute('title'), 'नीचे से ऊपर खिसका: [5] → [3]');
    assert.ok(env.doc.querySelector('.drm-vdiff-legend'), 'Legend must render inside bundled visual diff');

    env.$('#drm-save-all-btn').trigger('click');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(edits.length, 1);
    assert.ok(edits[0].text.includes('<ref name="VM_Main">{{समाचार सन्दर्भ|'));
    assert.ok(edits[0].text.includes('|archive-url=https://web.archive.org/web/2025/https://vm.example.org/news'));
    assert.ok(edits[0].text.includes('|date=2025-02-01'));
});
