'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const {
    normalizeUrlKey,
    extractIdentifiersFromText,
    isbn10To13,
    canonicalClusterTargetKey,
    isCompositeCitationWikitext
} = require('../../../src/core/urlAndIds');
const {
    extractDiffBreakdown,
    stripPageLocatorsForRp
} = require('../../../src/core/differentiation');
const {
    consolidateDuplicateRefsInWikitext
} = require('../../../src/core/wikitextFixer');
const { extractDuplicatesFromDOM } = require('../../../src/dom/domScanner');
const {
    ensurePreviewRefList,
    buildVisualDiffAndPreviewHtml,
    wireVisualSubtabs
} = require('../../../src/dom/visualPreview');
const { initUnifiedDupRefUI } = require('../../../src/ui/specialPageUI');

function createTestJQuery(doc) {
    function queryWithPseudo(root, selector) {
        if (selector.includes(':not(:disabled)')) {
            const cleanSel = selector.replace(':not(:disabled)', '');
            return Array.from(root.querySelectorAll(cleanSel)).filter((el) => !el.disabled);
        }
        return Array.from(root.querySelectorAll(selector));
    }

    function wrap(input) {
        let els = [];
        if (!input) {
            els = [];
        } else if (typeof input === 'string') {
            const trimmed = input.trim();
            if (trimmed.charAt(0) === '<') {
                const tpl = doc.createElement('template');
                tpl.innerHTML = trimmed;
                els = Array.from(tpl.content.childNodes).filter((n) => n.nodeType === 1);
            } else {
                els = queryWithPseudo(doc, trimmed);
            }
        } else if (input._isTestJq) {
            return input;
        } else if (Array.isArray(input)) {
            els = input.filter(Boolean);
        } else if (input.nodeType) {
            els = [input];
        }

        const api = {
            _isTestJq: true,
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
                els.forEach((el) => { el.setAttribute(name, val); });
                return api;
            },
            prop(name, val) {
                if (val === undefined) return els[0] ? Boolean(els[0][name]) : false;
                els.forEach((el) => { el[name] = val; });
                return api;
            },
            css(propOrObj, val) {
                els.forEach((el) => {
                    if (typeof propOrObj === 'string') el.style[propOrObj] = val;
                    else if (propOrObj && typeof propOrObj === 'object') Object.assign(el.style, propOrObj);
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
                    el.style.display = flag === undefined ? (el.style.display === 'none' ? '' : 'none') : (flag ? '' : 'none');
                });
                return api;
            },
            is(sel) {
                if (!els[0]) return false;
                if (sel === ':checked') return Boolean(els[0].checked);
                if (sel === ':visible') return els[0].style.display !== 'none';
                return els[0].matches ? els[0].matches(sel) : false;
            },
            addClass(cls) {
                els.forEach((el) => el.classList.add(...cls.split(/\s+/).filter(Boolean)));
                return api;
            },
            removeClass(cls) {
                els.forEach((el) => el.classList.remove(...cls.split(/\s+/).filter(Boolean)));
                return api;
            },
            find(sel) {
                const found = [];
                els.forEach((el) => found.push(...queryWithPseudo(el, sel)));
                return wrap(found);
            },
            closest(sel) {
                return (!els[0] || !els[0].closest) ? wrap([]) : wrap(els[0].closest(sel));
            },
            next(sel) {
                if (!els[0]) return wrap([]);
                const nx = els[0].nextElementSibling;
                if (!nx || (sel && !(nx.matches && nx.matches(sel)))) return wrap([]);
                return wrap([nx]);
            },
            prev(sel) {
                if (!els[0]) return wrap([]);
                const pv = els[0].previousElementSibling;
                if (!pv || (sel && !(pv.matches && pv.matches(sel)))) return wrap([]);
                return wrap([pv]);
            },
            after(content) {
                if (!els[0] || !els[0].parentNode) return api;
                const nodes = wrap(content);
                for (let i = 0; i < nodes.length; i++) els[0].parentNode.insertBefore(nodes[i], els[0].nextSibling);
                return api;
            },
            append(...args) {
                if (!els[0]) return api;
                args.forEach((arg) => {
                    const items = wrap(arg);
                    for (let i = 0; i < items.length; i++) els[0].appendChild(items[i]);
                });
                return api;
            },
            empty() {
                els.forEach((el) => { el.innerHTML = ''; });
                return api;
            },
            remove() {
                els.forEach((el) => { if (el.parentNode) el.parentNode.removeChild(el); });
                return api;
            },
            each(fn) {
                els.forEach((el, idx) => fn.call(el, idx, el));
                return api;
            },
            eq(idx) {
                return wrap(els[idx] ? [els[idx]] : []);
            },
            last() {
                return wrap(els.length ? [els[els.length - 1]] : []);
            },
            filter(fn) {
                return wrap(els.filter((el, idx) => fn.call(el, idx, el)));
            },
            scrollTop(v) {
                if (els[0] && v !== undefined) els[0].scrollTop = v;
                return api;
            },
            focus() {
                if (els[0] && els[0].focus) els[0].focus();
                return api;
            },
            on(ev, selOrFn, maybeFn) {
                if (typeof selOrFn === 'function') {
                    els.forEach((el) => el.addEventListener(ev, selOrFn));
                } else if (typeof maybeFn === 'function') {
                    els.forEach((el) => {
                        el.addEventListener(ev, function (e) {
                            const target = e.target && e.target.closest ? e.target.closest(selOrFn) : null;
                            if (target && el.contains(target)) maybeFn.call(target, e);
                        });
                    });
                }
                return api;
            },
            trigger(ev) {
                els.forEach((el) => el.dispatchEvent(new doc.defaultView.Event(ev, { bubbles: true })));
                return api;
            }
        };

        els.forEach((el, idx) => { api[idx] = el; });
        return api;
    }

    return function (arg) {
        if (typeof arg === 'function') {
            arg();
            return;
        }
        return wrap(arg);
    };
}

function flushAsync(ms = 40) {
    return new Promise((r) => setTimeout(r, ms));
}

test('v6.2: normalizeUrlKey strips tracking params while preserving meaningful params', () => {
    assert.equal(
        normalizeUrlKey('https://news.example.com/article?id=42&utm_source=x&utm_medium=social&fbclid=IwAR123&gclid=abc'),
        'news.example.com/article?id=42'
    );
    assert.equal(
        normalizeUrlKey('https://news.example.com/story?utm_campaign=fall&ref_src=twsrc&ref_url=x'),
        'news.example.com/story'
    );
    assert.equal(
        normalizeUrlKey('https://news.example.com/view?page=3&sort=asc'),
        'news.example.com/view?page=3&sort=asc'
    );
});

test('v6.2: isbn10To13 and canonicalClusterTargetKey unify ISBN-10/13, PMID, PMC, arXiv, JSTOR, and Bibcode across forms', () => {
    assert.equal(isbn10To13('080442957X'), '9780804429573');
    // Preserve raw identifier contract in extractIdentifiersFromText
    assert.deepEqual(extractIdentifiersFromText('ISBN 0-8044-2957-X'), [
        { type: 'isbn', value: '080442957X', key: 'isbn:080442957X' }
    ]);

    assert.equal(canonicalClusterTargetKey('isbn:080442957X'), 'isbn:9780804429573');
    assert.equal(canonicalClusterTargetKey('isbn:9780804429573'), 'isbn:9780804429573');

    assert.equal(canonicalClusterTargetKey('pmid:12345678'), 'pmid:12345678');
    assert.equal(canonicalClusterTargetKey('pubmed.ncbi.nlm.nih.gov/12345678'), 'pmid:12345678');

    assert.equal(canonicalClusterTargetKey('pmc:7654321'), 'pmc:7654321');
    assert.equal(canonicalClusterTargetKey('pmc.ncbi.nlm.nih.gov/articles/PMC7654321'), 'pmc:7654321');

    assert.equal(canonicalClusterTargetKey('arxiv:2301.00001v2'), 'arxiv:2301.00001v2');
    assert.equal(canonicalClusterTargetKey('arxiv.org/abs/2301.00001v2'), 'arxiv:2301.00001v2');

    assert.equal(canonicalClusterTargetKey('jstor:41234567'), 'jstor:41234567');
    assert.equal(canonicalClusterTargetKey('jstor.org/stable/41234567'), 'jstor:41234567');

    assert.equal(canonicalClusterTargetKey('bibcode:2020ApJ...890..123A'), 'bibcode:2020apj...890..123a');
    assert.equal(canonicalClusterTargetKey('ui.adsabs.harvard.edu/abs/2020ApJ...890..123A/abstract'), 'bibcode:2020apj...890..123a');

    // DOM scanner unifies ISBN-10 vs ISBN-13 and UTM-tagged URLs
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <ol class="references">
            <li id="d1"><span class="reference-text">Book One ISBN 0-8044-2957-X</span></li>
            <li id="d2"><span class="reference-text">Book One ISBN 978-0-8044-2957-3</span></li>
            <li id="d3"><span class="reference-text"><a href="https://site.example.org/news?id=9&utm_source=twitter">News</a></span></li>
            <li id="d4"><span class="reference-text"><a href="https://site.example.org/news?id=9">News</a></span></li>
        </ol>
    </body></html>`);
    const domDups = extractDuplicatesFromDOM(dom.window.document, 0);
    assert.equal(domDups.length, 2);
});

test('v6.2: opt-in useRpTemplate consolidates different page ranges into {{rp|...}} while keeping default strict separation', () => {
    const wt = [
        'वाक्य १<ref>{{cite book|title=भारत का इतिहास|author=शर्मा|isbn=978-81-000-0001-0|pages=47–49}}</ref>',
        'वाक्य २<ref>{{cite book|title=भारत का इतिहास|author=शर्मा|isbn=978-81-000-0001-0|pages=49–52}}</ref>',
        'वाक्य ३<ref>{{cite book|title=भारत का इतिहास|author=शर्मा|isbn=978-81-000-0001-0|pages=54–74}}</ref>'
    ].join(' ');

    // Default mode: preserve page separation -> DO NOT merge
    const strictRes = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(strictRes.changed, false);

    // Opt-in {{rp}} mode -> consolidate into single named ref + {{rp|...}}
    const rpRes = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(rpRes.changed, true);
    assert.equal(rpRes.mergedCount, 2);
    assert.equal(rpRes.details[0].isRpCluster, true);
    assert.ok(!rpRes.newWikitext.includes('|pages=47–49'));
    assert.ok(rpRes.newWikitext.includes('{{rp|47–49}}'));
    assert.ok(rpRes.newWikitext.includes('{{rp|49–52}}'));
    assert.ok(rpRes.newWikitext.includes('{{rp|54–74}}'));
    // Consecutive differing {{rp}} citations must NOT collapse adjacent tags
    assert.equal(rpRes.collapsedRepeatCount, 0);

    // Prose trailing pages + stripPageLocatorsForRp helper
    const breakdown = extractDiffBreakdown('{{cite book|title=Test|isbn=9781234567897}} पृष्ठ 47-49');
    assert.equal(breakdown.pageRangeText, '47–49');
    assert.equal(stripPageLocatorsForRp('{{cite book|title=Test|isbn=9781234567897}} पृष्ठ 47-49'), '{{cite book|title=Test|isbn=9781234567897}}');
});

test('v6.2: Inline-to-LDR matching reuses LDR name without mutating LDR and remaps {{r|...}} calls', () => {
    const wt = [
        'पाठ एक<ref>{{cite web|url=https://ldr.example.org/doc|title=Doc|date=2024}}</ref>',
        'पाठ दो<ref name="dupInline">{{cite web|url=https://ldr.example.org/doc|title=Doc|author=अजय|archive-url=https://web.archive.org/web/2024/https://ldr.example.org/doc}}</ref>',
        'अतिरिक्त प्रयोग {{r|dupInline|p=12}}',
        '== सन्दर्भ ==',
        '<references>',
        '<ref name="masterLdr">{{cite web|url=https://ldr.example.org/doc|title=Doc}}</ref>',
        '</references>'
    ].join('\n');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.changed, true);
    assert.equal(res.details[0].isLdrMatch, true);
    assert.equal(res.details[0].refName, 'masterLdr');
    assert.ok(res.newWikitext.includes('पाठ एक<ref name="masterLdr" />'));
    assert.ok(res.newWikitext.includes('पाठ दो<ref name="masterLdr" />'));
    assert.ok(res.newWikitext.includes('{{r|masterLdr|p=12}}'));
    // LDR definition must remain intact
    assert.ok(res.newWikitext.includes('<references>\n<ref name="masterLdr">{{cite web|url=https://ldr.example.org/doc|title=Doc}}</ref>\n</references>'));
});

test('v6.2: metadata enrichment copies missing safe Cite parameters into inline master tag without overwriting existing fields', () => {
    const wt = [
        'एक<ref>{{cite web|url=https://enrich.example.org/item|title=समृद्ध शीर्षक}}</ref>',
        'दो<ref>{{cite web|url=https://enrich.example.org/item|title=समृद्ध शीर्षक|author=रमेश वर्मा|date=2023-05-10|archive-url=https://web.archive.org/web/2023/item}}</ref>'
    ].join(' ');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.changed, true);
    assert.match(res.newWikitext, /\|author=रमेश वर्मा/);
    assert.match(res.newWikitext, /\|date=2023-05-10/);
    assert.match(res.newWikitext, /\|archive-url=https:\/\/web\.archive\.org\/web\/2023\/item/);
    assert.match(res.newWikitext, /\/>$/);
});

test('v6.2 UI: sessionStorage draft restore/clear, Sandbox dry-run tab, low-sim warning badge, and Review .drm-cluster-chk selective save', async () => {
    // 1. Verify sessionStorage draft save & restoration across UI reloads
    const dom1 = new JSDOM('<!DOCTYPE html><html><body><h1 id="firstHeading"></h1><div id="mw-content-text"></div></body></html>', {
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef'
    });
    const doc1 = dom1.window.document;
    const $j1 = createTestJQuery(doc1);
    let apiCalls = 0;

    const makeMw = (apiImpl) => ({
        config: { get: (k) => (k === 'wgUserName' ? 'Vikram_Test' : null) },
        util: {
            addCSS() {},
            getUrl(t, p) { return '/wiki/' + encodeURIComponent(t) + (p ? '?' + new URLSearchParams(p).toString() : ''); },
            getParamValue() { return null; }
        },
        html: { escape: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') },
        loader: { load() {} },
        notify() {},
        Api: function () { return apiImpl; }
    });

    initUnifiedDupRefUI('scan', { window: dom1.window, document: doc1, mw: makeMw({}), jQuery: $j1 });
    $j1('#drm-input-a').val('ड्राफ्ट पृष्ठ १').trigger('input');
    $j1('#drm-tab-sandbox').trigger('click');

    const rawDraft = dom1.window.sessionStorage.getItem('drm_hiwiki_draft_v1');
    assert.ok(rawDraft);
    const parsedDraft = JSON.parse(rawDraft);
    assert.equal(parsedDraft.boxA, 'ड्राफ्ट पृष्ठ १');
    assert.equal(parsedDraft.mode, 'sandbox');

    // Reinitialize sharing same sessionStorage via env.window
    const dom2 = new JSDOM('<!DOCTYPE html><html><body><h1 id="firstHeading"></h1><div id="mw-content-text"></div></body></html>', {
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef'
    });
    const doc2 = dom2.window.document;
    const $j2 = createTestJQuery(doc2);
    doc2.execCommand = () => true;

    const savedEdits = [];
    const twoClusterWikitext = [
        'C1a<ref>{{cite web|url=https://c1.example.org/a|title=Cluster One}}</ref>',
        'C1b<ref>{{cite web|url=https://c1.example.org/a|title=Cluster One}}</ref>',
        'C2a<ref>{{cite web|url=https://c2.example.org/b|title=Cluster Two}}</ref>',
        'C2b<ref>{{cite web|url=https://c2.example.org/b|title=Cluster Two}}</ref>'
    ].join('\n');

    const apiMock = {
        get(params) {
            apiCalls++;
            if (params.action === 'parse') {
                return Promise.resolve({
                    parse: {
                        title: params.page,
                        categories: [],
                        text: '<ol class="references">' +
                            '<li id="r1"><span class="reference-text"><a href="https://lowsim.example/1">Completely distinct citation words alpha</a></span></li>' +
                            '<li id="r2"><span class="reference-text"><a href="https://lowsim.example/1">Zz</a></span></li>' +
                            '</ol>'
                    }
                });
            }
            if (params.action === 'query') {
                return Promise.resolve({
                    query: {
                        pages: [{
                            title: 'ReviewTarget',
                            revisions: [{
                                revid: 777,
                                timestamp: '2026-11-27T01:00:00Z',
                                slots: { main: { content: twoClusterWikitext } }
                            }]
                        }]
                    }
                });
            }
            return Promise.resolve({});
        },
        post(params) {
            apiCalls++;
            if (params.action === 'compare') {
                return Promise.resolve({ compare: { body: '<tr><td>old diff preview</td></tr>' } });
            }
            return Promise.resolve({});
        },
        postWithToken(tok, params) {
            apiCalls++;
            savedEdits.push({ tok, params });
            return Promise.resolve({ edit: { result: 'Success' } });
        }
    };

    initUnifiedDupRefUI('scan', {
        window: dom2.window,
        document: doc2,
        sessionStorage: dom1.window.sessionStorage,
        mw: makeMw(apiMock),
        jQuery: $j2
    });

    assert.equal($j2('#drm-input-a').val(), 'ड्राफ्ट पृष्ठ १');
    assert.ok($j2('#drm-tab-sandbox')[0].classList.contains('drm-tab-active'));

    // Clear both removes sessionStorage draft
    $j2('#drm-clear-both-btn').trigger('click');
    assert.equal(dom1.window.sessionStorage.getItem('drm_hiwiki_draft_v1'), null);

    // 2. Sandbox tab runs completely offline (0 API calls)
    const callsBeforeSandbox = apiCalls;
    $j2('#drm-sandbox-input').val(
        'अ<ref>{{cite book|title=पुस्तक|isbn=9788100000010|pages=10}}</ref> ब<ref>{{cite book|title=पुस्तक|isbn=9788100000010|pages=20}}</ref>'
    );
    $j2('#drm-sandbox-use-rp').prop('checked', true);
    $j2('#drm-sandbox-run-btn').trigger('click');
    assert.equal(apiCalls, callsBeforeSandbox);
    assert.ok($j2('#drm-sandbox-output').val().includes('{{rp|10}}'));
    assert.ok($j2('#drm-sandbox-output').val().includes('{{rp|20}}'));
    assert.equal($j2('#drm-sandbox-copy-btn').prop('disabled'), false);

    // 3. Scan tab shows low-similarity (< 40%) warning badge when minSim === 0
    $j2('#drm-tab-scan').trigger('click');
    $j2('#drm-input-a').val('LowSimPage');
    $j2('#drm-scan-start-btn').trigger('click');
    await flushAsync();
    assert.ok(doc2.querySelector('.drm-lowsim-warn'));

    // 4. Fix Review mode selective cluster checkboxes (.drm-cluster-chk)
    $j2('#drm-clear-table-btn').trigger('click');
    $j2('#drm-tab-fix').trigger('click');
    $j2('#drm-input-a').val('ReviewTarget');
    $j2('#drm-fix-start-btn').trigger('click');
    await flushAsync();

    // Open diff preview first to populate cachedDiffHtml & open diff row
    $j2('.drm-diff-preview-btn').trigger('click');
    await flushAsync();
    assert.equal(doc2.querySelectorAll('tr.drm-diff-row').length, 1);

    // Uncheck cluster 1 (keep only cluster 0) -> closes open diff row and updates saved wikitext
    const chks = doc2.querySelectorAll('.drm-cluster-chk');
    assert.equal(chks.length, 2);
    chks[1].checked = false;
    chks[1].dispatchEvent(new dom2.window.Event('change', { bubbles: true }));
    assert.equal(doc2.querySelectorAll('tr.drm-diff-row').length, 0);
    assert.equal($j2('.drm-single-save-btn').prop('disabled'), false);

    // Uncheck cluster 0 too -> disables save button & hides save-all
    const chksAfter1 = doc2.querySelectorAll('.drm-cluster-chk');
    chksAfter1[0].checked = false;
    chksAfter1[0].dispatchEvent(new dom2.window.Event('change', { bubbles: true }));
    assert.equal($j2('.drm-single-save-btn').prop('disabled'), true);
    assert.equal(doc2.getElementById('drm-save-all-btn').style.display, 'none');

    // Re-check cluster 0 only -> save commits ONLY cluster 0 consolidation (cluster 2 stays unmerged)
    const chksAfter2 = doc2.querySelectorAll('.drm-cluster-chk');
    chksAfter2[0].checked = true;
    chksAfter2[0].dispatchEvent(new dom2.window.Event('change', { bubbles: true }));
    assert.equal($j2('.drm-single-save-btn').prop('disabled'), false);
    $j2('.drm-single-save-btn').trigger('click');
    await flushAsync();

    assert.equal(savedEdits.length, 1);
    assert.ok(savedEdits[0].params.text.includes('C1b<ref name="'));
    assert.ok(savedEdits[0].params.text.includes('C2b<ref>{{cite web|url=https://c2.example.org/b|title=Cluster Two}}</ref>'));
});

test('v6.2 rp-hardening: composite multi-source refs, prose notes/quotes, targetless cites/harvnb, Devanagari/decimal {{rp}}, |at=/mid-prose stripping, LDR+rp, and {{r|group|"..."}}', () => {
    // 1. Composite multi-citation & outside prose quote protection
    assert.equal(
        isCompositeCitationWikitext('(a) {{citation|last=Dyson|isbn=9780198829058|pages=14}}; (b) {{citation|last=Robb|isbn=9780230345492|page=46}}'),
        true
    );
    assert.equal(
        isCompositeCitationWikitext('{{cite book|title=भारत|url=https://books.google.com/a|isbn=9780198829058|page=14}}'),
        false
    );

    const compositeWt = [
        'अ<ref name="Combined">{{citation|last=Dyson|isbn=978-0-19-882905-8|pages=14–15}}; {{citation|last=Robb|isbn=978-0-230-34549-2|page=46}}</ref>',
        'ब<ref name="Single">{{citation|last=Dyson|isbn=978-0-19-882905-8|page=219}}</ref>',
        'स<ref name="QuoteNote">{{citation|last=Dyson|isbn=978-0-19-882905-8|page=1}} उद्धरण: "विशेष ऐतिहासिक उद्धरण यहाँ सुरक्षित रहना चाहिए"</ref>'
    ].join(' ');
    const compRes = consolidateDuplicateRefsInWikitext(compositeWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(compRes.changed, false);

    // 2. Targetless {{cite book}} without ISBN/URL & {{harvnb}} differing only by page numbers
    const noIdBookWt = 'क<ref>{{cite book|title=प्राचीन भारत|author=शर्मा|pages=47–49}}</ref> ख<ref>{{cite book|title=प्राचीन भारत|author=शर्मा|pages=54–74}}</ref>';
    const noIdBookRes = consolidateDuplicateRefsInWikitext(noIdBookWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(noIdBookRes.changed, true);
    assert.ok(noIdBookRes.newWikitext.includes('{{rp|47–49}}'));
    assert.ok(noIdBookRes.newWikitext.includes('{{rp|54–74}}'));
    assert.ok(!noIdBookRes.newWikitext.includes('|pages=47–49'));

    const harvWt = 'क<ref>{{harvnb|Copland|2001|p=71}}</ref> ख<ref>{{harvnb|Copland|2001|pp=75–78}}</ref>';
    const harvRes = consolidateDuplicateRefsInWikitext(harvWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(harvRes.changed, true);
    assert.ok(harvRes.newWikitext.includes('{{harvnb|Copland|2001}}</ref>{{rp|71}}'));
    assert.ok(harvRes.newWikitext.includes('/>{{rp|75–78}}'));

    // 3. Devanagari numerals, decimal paragraphs, |at=/|loc=, and mid-prose page stripping
    const devDecimalAtWt = [
        'क<ref>{{cite book|title=इतिहास|isbn=9788100000010|pages=४७–४९}}</ref>',
        'ख<ref>{{cite book|title=इतिहास|isbn=9788100000010|pages=४९–५२}}</ref>'
    ].join(' ');
    const devRes = consolidateDuplicateRefsInWikitext(devDecimalAtWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.ok(devRes.newWikitext.includes('{{rp|४७–४९}}'));
    assert.ok(devRes.newWikitext.includes('{{rp|४९–५२}}'));

    const decAtWt = [
        'क<ref>{{cite web|url=https://ex.org/r|title=Report|at=paras 27.3–27.4}}</ref>',
        'ख<ref>{{cite web|url=https://ex.org/r|title=Report|loc=219, 262}}</ref>'
    ].join(' ');
    const decAtRes = consolidateDuplicateRefsInWikitext(decAtWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(decAtRes.changed, true);
    assert.ok(!decAtRes.newWikitext.includes('|at='));
    assert.ok(!decAtRes.newWikitext.includes('|loc='));
    assert.ok(decAtRes.newWikitext.includes('{{rp|paras 27.3–27.4}}'));
    assert.ok(decAtRes.newWikitext.includes('{{rp|219, 262}}'));

    assert.equal(
        stripPageLocatorsForRp('शर्मा, भारत, [[ISBN 9788100000010]], पृ. 47–49, दिल्ली।'),
        'शर्मा, भारत, [[ISBN 9788100000010]], दिल्ली।'
    );

    // 4. Inline-to-LDR with useRpTemplate when LDR definition has no page numbers
    const ldrRpWt = [
        'क<ref>{{cite book|title=इतिहास|isbn=9788100000010|pages=47}}</ref>',
        'ख<ref>{{cite book|title=इतिहास|isbn=9788100000010|pages=52}}</ref>',
        '== सन्दर्भ ==',
        '<references>',
        '<ref name="hist">{{cite book|title=इतिहास|isbn=9788100000010}}</ref>',
        '</references>'
    ].join('\n');
    const ldrRpRes = consolidateDuplicateRefsInWikitext(ldrRpWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(ldrRpRes.changed, true);
    assert.equal(ldrRpRes.details[0].isLdrMatch, true);
    assert.equal(ldrRpRes.details[0].refName, 'hist');
    assert.ok(ldrRpRes.newWikitext.includes('क<ref name="hist" />{{rp|47}}'));
    assert.ok(ldrRpRes.newWikitext.includes('ख<ref name="hist" />{{rp|52}}'));

    // 5. {{r|group=web|"oldName"|p=25}}, {{r|1=oldName}}, and hair-space {{Rp}} repeat-collapse protection
    const rGroupWt = [
        'क<ref group="web" name="keep">{{cite web|url=https://ex.com/a|title=A}}</ref>',
        'ख<ref group="web" name="drop">{{cite web|url=https://ex.com/a|title=A}}</ref>',
        '{{r|group=web|"drop"|p=25}} {{r|group=web|1=drop}}',
        'ग<ref name="book">{{cite book|title=B|isbn=9788100000027}}</ref>\u200A{{Rp|10}}<ref name="book" />\u200A{{pn}}'
    ].join('\n');
    const rGroupRes = consolidateDuplicateRefsInWikitext(rGroupWt, 'url_and_sim', 0, false);
    assert.equal(rGroupRes.changed, true);
    assert.ok(rGroupRes.newWikitext.includes('{{r|group=web|"keep"|p=25}}'));
    assert.ok(rGroupRes.newWikitext.includes('{{r|group=web|1=keep}}'));
    assert.equal(rGroupRes.collapsedRepeatCount, 0);
});

test('v6.3 visualPreview + UI: ensures preview reflist, sanitizes HTML, and supports Visual Diff + Visual Preview in Review & Sandbox modes', async () => {
    // 1. Unit checks for visualPreview helpers & XSS sanitization
    assert.ok(ensurePreviewRefList('अ<ref>A</ref> ब<ref>A</ref>').includes('{{सन्दर्भसूची}}'));
    assert.equal(ensurePreviewRefList('अ<ref>A</ref>\n<references />'), 'अ<ref>A</ref>\n<references />');

    const utilDom = new JSDOM('<!DOCTYPE html><html><body><div id="host"></div></body></html>');
    const utilDoc = utilDom.window.document;
    const oldMockHtml = '<p>वाक्य १<sup class="reference">[1]</sup> और <sup class="reference">[2]</sup></p><ol class="references"><li>Book A</li><li>Book A</li></ol>';
    const newMockHtml = '<p>वाक्य १<sup class="reference">[1]</sup><span class="reference"><sup>:47–49</sup></span> और <sup class="reference">[1]</sup><span class="reference"><sup>:54–74</sup></span><script>window.pwn=1</script><a href="javascript:alert(1)" onclick="alert(2)"></a></p><ol class="references"><li><span class="mw-cite-backlink"><a>↑</a> <a>^</a></span> Book</li></ol>';
    const visHtml = buildVisualDiffAndPreviewHtml(utilDoc, oldMockHtml, newMockHtml, { templateRemoved: true });
    const host = utilDoc.getElementById('host');
    host.innerHTML = visHtml;
    wireVisualSubtabs(host);

    assert.ok(!host.innerHTML.includes('<script'));
    assert.ok(!host.innerHTML.includes('onclick='));
    assert.ok(!host.innerHTML.includes('javascript:'));
    assert.ok(host.querySelector('.drm-vdiff-cell-old'));
    assert.ok(host.querySelector('.drm-vdiff-cell-new'));
    assert.ok(host.querySelector('.drm-vdiff-ref-removed'));
    assert.ok(host.querySelector('.drm-vdiff-ref-merged'));
    assert.match(host.textContent, /रखरखाव साँचा हटाया गया/);

    host.querySelector('.drm-vdiff-subtab-btn[data-vview="full"]').click();
    assert.equal(host.querySelector('.drm-vdiff-diff-pane').style.display, 'none');
    assert.equal(host.querySelector('.drm-vdiff-full-pane').style.display, '');

    // 2. Full UI E2E: Review Mode Visual button + Wikitext/Visual diff tabs + cluster uncheck cache invalidation + Sandbox Visual button
    const dom = new JSDOM('<!DOCTYPE html><html><body><h1 id="firstHeading"></h1><div id="mw-content-text"></div></body></html>', {
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef'
    });
    const doc = dom.window.document;
    const $j = createTestJQuery(doc);

    const parseLog = [];
    const compareLog = [];
    const apiMock = {
        get(params) {
            if (params.action === 'query') {
                return Promise.resolve({
                    query: {
                        pages: [{
                            title: 'VisualReviewPage',
                            revisions: [{
                                revid: 505,
                                timestamp: '2026-11-27T04:00:00Z',
                                slots: {
                                    main: {
                                        content: 'पृष्ठ १<ref>{{cite web|url=https://a.example/1|title=One}}</ref> और <ref>{{cite web|url=https://a.example/1|title=One}}</ref>\nपृष्ठ २<ref>{{cite web|url=https://b.example/2|title=Two}}</ref> और <ref>{{cite web|url=https://b.example/2|title=Two}}</ref>'
                                    }
                                }
                            }]
                        }]
                    }
                });
            }
            return Promise.resolve({});
        },
        post(params) {
            if (params.action === 'compare') {
                compareLog.push(params);
                return Promise.resolve({ compare: { body: '<tr><td>wikitext compare chunk</td></tr>' } });
            }
            if (params.action === 'parse') {
                parseLog.push({ title: params.title, text: params.text });
                const isConsolidated = String(params.text || '').includes('name=');
                const body = isConsolidated
                    ? '<p>क<sup class="reference">[1]</sup></p><ol class="references"><li><span class="mw-cite-backlink"><a>↑</a> <a>^</a></span> Cite</li></ol>'
                    : '<p>क<sup class="reference">[1]</sup> और <sup class="reference">[2]</sup></p><ol class="references"><li>Cite</li><li>Cite</li></ol>';
                return Promise.resolve({ parse: { text: body } });
            }
            return Promise.resolve({});
        },
        postWithToken() {
            return Promise.resolve({ edit: { result: 'Success' } });
        }
    };

    const mwMock = {
        config: { get: (k) => (k === 'wgUserName' ? 'Vikram_Test' : null) },
        util: {
            addCSS() {},
            getUrl(t, p) { return '/wiki/' + encodeURIComponent(t) + (p ? '?' + new URLSearchParams(p).toString() : ''); },
            getParamValue() { return null; }
        },
        html: { escape: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') },
        loader: { load() {} },
        notify() {},
        Api: function () { return apiMock; }
    };

    initUnifiedDupRefUI('fix', { window: dom.window, document: doc, mw: mwMock, jQuery: $j });
    $j('#drm-input-a').val('VisualReviewPage');
    $j('#drm-fix-start-btn').trigger('click');
    await flushAsync();

    // Clicking row Visual button directly opens drawer in visual mode
    $j('.drm-visual-preview-btn').trigger('click');
    await flushAsync();
    assert.equal(doc.querySelectorAll('tr.drm-diff-row').length, 1);
    assert.equal(doc.querySelector('tr.drm-diff-row').getAttribute('data-diff-mode'), 'visual');
    assert.ok(doc.querySelector('.drm-vdiff-container'));
    assert.equal(parseLog.length, 2);

    // Switch inside drawer to Wikitext Diff tab
    $j('.drm-diff-tab-wt').trigger('click');
    await flushAsync();
    assert.equal(doc.querySelector('tr.drm-diff-row').getAttribute('data-diff-mode'), 'wikitext');
    assert.equal(compareLog.length, 1);
    assert.ok(doc.querySelector('.drm-diff-scroll').innerHTML.includes('wikitext compare chunk'));

    // Switch back to Visual Diff tab -> uses cachedVisualDiffHtml without extra parse calls
    $j('.drm-diff-tab-vis').trigger('click');
    await flushAsync();
    assert.equal(parseLog.length, 2);
    assert.ok(doc.querySelector('.drm-vdiff-container'));

    // Unchecking a cluster clears visual cache & closes drawer, next Visual click re-parses
    const chks = doc.querySelectorAll('.drm-cluster-chk');
    chks[1].checked = false;
    chks[1].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(doc.querySelectorAll('tr.drm-diff-row').length, 0);

    $j('.drm-visual-preview-btn').trigger('click');
    await flushAsync();
    assert.equal(parseLog.length, 4);

    // Sandbox Tab: Wikitext + Visual Preview button runs consolidation, auto-appends {{सन्दर्भसूची}} only for preview parse, and renders visual preview
    $j('#drm-tab-sandbox').trigger('click');
    $j('#drm-sandbox-input').val('परीक्षण<ref>{{cite book|title=पुस्तक|isbn=9788100000010|pages=47}}</ref> और <ref>{{cite book|title=पुस्तक|isbn=9788100000010|pages=54}}</ref>');
    $j('#drm-sandbox-use-rp').prop('checked', true);
    $j('#drm-sandbox-visual-btn').trigger('click');
    await flushAsync();

    assert.ok($j('#drm-sandbox-output').val().includes('{{rp|47}}'));
    assert.ok($j('#drm-sandbox-output').val().includes('{{rp|54}}'));
    // Actual output box must NOT contain injected preview reflist header
    assert.ok(!$j('#drm-sandbox-output').val().includes('पूर्वावलोकन सन्दर्भ सूची'));
    // Preview API calls DID include temporary {{सन्दर्भसूची}} so footnotes render
    assert.equal(parseLog.length, 6);
    assert.ok(parseLog[4].text.includes('{{सन्दर्भसूची}}'));
    assert.ok(parseLog[5].text.includes('{{सन्दर्भसूची}}'));
    assert.equal(doc.getElementById('drm-sandbox-visual-wrap').style.display, '');
    assert.ok(doc.getElementById('drm-sandbox-visual-content').querySelector('.drm-vdiff-container'));
});

test('v6.4 proactive guards: blocks Archive.org/Google Books/PDF deep page links in {{rp}}, differing title volumes, typo-ISBN different books/authors, and conflicting editions', () => {
    // 1. Archive.org [https://.../page/76 76]–77 must NOT produce broken {{rp|[https //archive org...]}},
    //    while identical page links still consolidate safely without touching the URL
    const iaWt = [
        'अ<ref>{{cite book|last=Jaffrelot|title=Dr Ambedkar|url=https://archive.org/details/drambedkaruntouc0000jaff|isbn=1850654492|page=[https://archive.org/details/drambedkaruntouc0000jaff/page/4 4]}}</ref>',
        'ब<ref>{{cite book|last=Jaffrelot|title=Dr Ambedkar|url=https://archive.org/details/drambedkaruntouc0000jaff|isbn=1850654492|pages=[https://archive.org/details/drambedkaruntouc0000jaff/page/76 76]–77}}</ref>',
        'स<ref>{{cite book|last=Jaffrelot|title=Dr Ambedkar|url=https://archive.org/details/drambedkaruntouc0000jaff|isbn=978-1-85065-449-0|pages=[https://archive.org/details/drambedkaruntouc0000jaff/page/76 76]–77}}</ref>',
        'द<ref>{{cite book|last=Jaffrelot|title=Dr Ambedkar|url=https://archive.org/details/drambedkaruntouc0000jaff|isbn=1850654492|pages=[https://archive.org/details/drambedkaruntouc0000jaff/page/154 154]–155}}</ref>'
    ].join(' ');
    const iaRes = consolidateDuplicateRefsInWikitext(iaWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(iaRes.changed, true);
    assert.equal(iaRes.mergedCount, 1);
    assert.equal(iaRes.details[0].isRpCluster, false);
    assert.ok(!iaRes.newWikitext.includes('{{rp|'));
    assert.ok(iaRes.newWikitext.includes('page/4 4]'));
    assert.ok(iaRes.newWikitext.includes('page/154 154]–155'));

    // 2. Deep page-pinned Google Books (&pg=), Archive.org (/page/), HathiTrust (seq=), and PDF (#page=) stay separate even without |page=
    const urlPinnedWt = [
        'क<ref>{{cite book|url=https://books.google.com/books?id=XYZ&pg=PA37|isbn=9788171542376}}</ref>',
        'ख<ref>{{cite book|url=https://books.google.com/books?id=XYZ&pg=PA403|isbn=9788171542376}}</ref>',
        'ग<ref>{{cite web|url=https://example.org/doc.pdf#page=12|doi=10.1000/x}}</ref>',
        'घ<ref>{{cite web|url=https://example.org/doc.pdf#page=55|doi=10.1000/x}}</ref>'
    ].join(' ');
    assert.equal(consolidateDuplicateRefsInWikitext(urlPinnedWt, 'url_and_sim', 0, false, { useRpTemplate: true }).changed, false);
    assert.equal(consolidateDuplicateRefsInWikitext(urlPinnedWt, 'url_and_sim', 0, false, { useRpTemplate: false }).changed, false);

    // 3. Volume/Part embedded inside |title= (Vol. 7 vs Vol. 8, खंड १ vs खंड २) never merges
    const titleVolWt = [
        'अ<ref>{{cite book|title=Ambedkar (Vol. 7)|isbn=9789380092300|pages=10}}</ref>',
        'ब<ref>{{cite book|title=Ambedkar (Vol. 8)|isbn=9789380092300|pages=10}}</ref>',
        'स<ref>{{cite book|title=इतिहास (खंड १)|author=शर्मा|pages=20}}</ref>',
        'द<ref>{{cite book|title=इतिहास (खंड २)|author=शर्मा|pages=30}}</ref>'
    ].join(' ');
    assert.equal(consolidateDuplicateRefsInWikitext(titleVolWt, 'url_and_sim', 0, false, { useRpTemplate: false }).changed, false);
    assert.equal(consolidateDuplicateRefsInWikitext(titleVolWt, 'url_and_sim', 0, false, { useRpTemplate: true }).changed, false);

    // 4. Conflicting book years/editions, differing titles sharing a typo ISBN, differing authors, and non-numeric |at= never use {{rp}}
    const unsafeRpWt = [
        'क<ref>{{cite book|last=Keer|title=Dr Ambedkar|year=1971|isbn=8171542379|pages=37–38}}</ref>',
        'ख<ref>{{cite book|last=Keer|title=Dr Ambedkar|year=2005|isbn=8171542379|pages=403–404}}</ref>',
        'ग<ref>{{cite book|last=जाधव|title=प्रज्ञा महामानवाची (खंड २)|isbn=9789380092300|pages=344–350}}</ref>',
        'घ<ref>{{cite book|last=जाधव|title=बोल महामानवाचे|isbn=9789380092300|pages=5}}</ref>',
        'ङ<ref>{{cite book|last=शर्मा|title=एक ग्रंथ|isbn=9788100000096|pages=10}}</ref>',
        'च<ref>{{cite book|last=कांबळे|title=एक ग्रंथ|isbn=9788100000096|pages=20}}</ref>',
        'छ<ref>{{cite web|url=https://ex.org/note|title=Report|at=Appendix table summary}}</ref>',
        'ज<ref>{{cite web|url=https://ex.org/note|title=Report|at=Closing remarks section}}</ref>'
    ].join(' ');
    const unsafeRes = consolidateDuplicateRefsInWikitext(unsafeRpWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(unsafeRes.changed, false);

    // 5. Same edition + same book + plain numeric pages STILL merges cleanly when useRpTemplate=true
    const safeSameEditionWt = 'एक<ref>{{Cite book|title=Dr. Ambedkar (Vol. 7)|last=Khairmode|year=1985|pages=273}}</ref> दो<ref>{{Cite book|title=Dr. Ambedkar (Vol. 7)|last=Khairmode|year=1985|pages=245}}</ref>';
    const safeRes = consolidateDuplicateRefsInWikitext(safeSameEditionWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(safeRes.changed, true);
    assert.ok(safeRes.newWikitext.includes('{{rp|273}}'));
    assert.ok(safeRes.newWikitext.includes('{{rp|245}}'));
});
