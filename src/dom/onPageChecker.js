'use strict';

// @bundle-ignore-start
const { OPEN_LINK, CLOSE_LINK, DRM_USER_AGENT } = require('../core/constants');
const { consolidateDuplicateRefsInWikitext, buildFixEditSummary } = require('../core/wikitextFixer');
const { extractRefListsFromDoc, extractDuplicatesFromDOM } = require('./domScanner');
const { buildVisualDiffAndPreviewHtml, wireVisualSubtabs, VISUAL_PREVIEW_CSS } = require('./visualPreview');
const { formatMwApiError, createMwApiClient } = require('../mw/apiClient');
// @bundle-ignore-end

function _resolveReflistContainer(olEl) {
    if (!olEl) return null;
    if (olEl.closest) {
        const reflist = olEl.closest('.reflist');
        if (reflist && reflist.tagName !== 'BODY' && !reflist.classList.contains('mw-parser-output')) {
            return reflist;
        }
        const wrap = olEl.closest('.mw-references-wrap');
        if (wrap && wrap.tagName !== 'BODY' && !wrap.classList.contains('mw-parser-output')) {
            return wrap;
        }
    }
    return olEl;
}

function _findHeadingBeforeReflist(reflistEl) {
    let cur = reflistEl;
    while (cur && cur.parentElement) {
        let sib = cur.previousElementSibling;
        while (sib) {
            if (sib.classList && sib.classList.contains('mw-heading')) {
                const innerH = sib.querySelector('h1, h2, h3, h4, h5, h6') || sib;
                return { headingEl: innerH, containerEl: sib };
            }
            if (/^H[1-6]$/i.test(sib.tagName)) {
                return { headingEl: sib, containerEl: sib };
            }
            if (
                (sib.classList && (sib.classList.contains('reflist') || sib.classList.contains('mw-references-wrap'))) ||
                (sib.tagName.toLowerCase() === 'ol' && sib.classList && sib.classList.contains('references')) ||
                (sib.querySelector && sib.querySelector('ol.references, .reflist, .mw-references-wrap'))
            ) {
                return { headingEl: null, containerEl: null };
            }
            if (sib.querySelector) {
                const nestedH = sib.querySelector('h1, h2, h3, h4, h5, h6');
                if (nestedH) {
                    return { headingEl: nestedH, containerEl: sib };
                }
            }
            sib = sib.previousElementSibling;
        }

        const parent = cur.parentElement;
        if (
            !parent ||
            parent.tagName === 'BODY' ||
            parent.tagName === 'HTML' ||
            parent.id === 'mw-content-text' ||
            (parent.classList && parent.classList.contains('mw-parser-output'))
        ) {
            break;
        }
        cur = parent;
    }
    return { headingEl: null, containerEl: null };
}

function findReferenceSections(doc) {
    if (!doc || !doc.querySelectorAll) return [];
    const lists = extractRefListsFromDoc(doc);
    const sections = [];

    for (let i = 0; i < lists.length; i++) {
        const entry = lists[i];
        const reflistEl = _resolveReflistContainer(entry.olElement);
        const headingInfo = _findHeadingBeforeReflist(reflistEl);
        sections.push({
            headingEl: headingInfo.headingEl,
            containerEl: headingInfo.containerEl,
            reflistEl: reflistEl,
            olEl: entry.olElement,
            sectionIndex: i,
            listIndex: entry.listIndex
        });
    }

    return sections;
}

function _openInPlaceQuickFixModal(targetDoc, env, client, pageName, pageTitleClean) {
    const existing = targetDoc.querySelector('.drm-quickfix-overlay');
    if (existing) existing.remove();

    const overlay = targetDoc.createElement('div');
    overlay.className = 'drm-quickfix-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const box = targetDoc.createElement('div');
    box.className = 'drm-quickfix-modal';

    const header = targetDoc.createElement('div');
    header.className = 'drm-quickfix-header';
    const hTitle = targetDoc.createElement('strong');
    hTitle.textContent = 'द्विरुक्त सन्दर्भ त्वरित पूर्वावलोकन एवं निस्तारण: ' + pageTitleClean;
    const closeBtn = targetDoc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mw-ui-button drm-quickfix-close-btn';
    closeBtn.textContent = 'बंद करें';
    closeBtn.addEventListener('click', function () {
        overlay.remove();
    });
    header.appendChild(hTitle);
    header.appendChild(closeBtn);

    const body = targetDoc.createElement('div');
    body.className = 'drm-quickfix-body';
    body.textContent = 'पृष्ठ का विकिटेक्स्ट एवं अंतर लोड हो रहा है...';

    const footer = targetDoc.createElement('div');
    footer.className = 'drm-quickfix-footer';
    footer.style.justifyContent = 'space-between';
    footer.style.alignItems = 'center';

    const rpLabel = targetDoc.createElement('label');
    rpLabel.style.fontSize = '12px';
    rpLabel.style.cursor = 'pointer';
    const rpChk = targetDoc.createElement('input');
    rpChk.type = 'checkbox';
    rpChk.className = 'drm-quickfix-rp-chk';
    rpChk.style.marginRight = '5px';
    rpChk.disabled = true;
    rpLabel.appendChild(rpChk);
    rpLabel.appendChild(targetDoc.createTextNode('भिन्न पृष्ठों वाले समान स्रोत को '));
    const rpCode = targetDoc.createElement('code');
    rpCode.textContent = '{{rp}}';
    rpLabel.appendChild(rpCode);
    rpLabel.appendChild(targetDoc.createTextNode(' से जोड़ें'));

    const saveBtn = targetDoc.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'mw-ui-button mw-ui-progressive drm-quickfix-save-btn';
    saveBtn.textContent = 'संशोधन सहेजें';
    saveBtn.disabled = true;
    footer.appendChild(rpLabel);
    footer.appendChild(saveBtn);

    box.appendChild(header);
    box.appendChild(body);
    box.appendChild(footer);
    overlay.appendChild(box);
    (targetDoc.body || targetDoc.documentElement).appendChild(overlay);

    const targetTitle = pageTitleClean || pageName;
    let currentAnalysis = null;
    let currentRealTitle = targetTitle;
    let loadedWikitext = '';
    let loadedRev = null;
    let activeViewMode = 'wikitext';
    let cachedWikitextDiff = undefined;
    let cachedVisualHtml = undefined;

    async function _loadAndRenderActiveView(diffWrap, wtBtn, visBtn) {
        if (!currentAnalysis || !currentAnalysis.changed) return;
        wtBtn.classList.toggle('drm-diff-tab-active', activeViewMode === 'wikitext');
        visBtn.classList.toggle('drm-diff-tab-active', activeViewMode === 'visual');

        if (activeViewMode === 'wikitext') {
            if (cachedWikitextDiff === undefined) {
                diffWrap.textContent = 'विकिटेक्स्ट अंतर लोड हो रहा है...';
                try {
                    cachedWikitextDiff = await client.compareWikitext(currentRealTitle, currentAnalysis.newWikitext, currentAnalysis.revid);
                } catch (cmpErr) {
                    cachedWikitextDiff = '';
                }
            }
            if (cachedWikitextDiff) {
                diffWrap.innerHTML = '<table class="diff diff-contentalign-left"><colgroup><col class="diff-marker" /><col class="diff-content" /><col class="diff-marker" /><col class="diff-content" /></colgroup><tbody>' + cachedWikitextDiff + '</tbody></table>';
            } else {
                const pre = targetDoc.createElement('pre');
                pre.style.whiteSpace = 'pre-wrap';
                pre.style.fontSize = '12px';
                pre.textContent = 'एकीकृत सन्दर्भ: ' + currentAnalysis.mergedCount + (currentAnalysis.templateRemoved ? ' | रखरखाव साँचा हटाया गया' : '');
                diffWrap.innerHTML = '';
                diffWrap.appendChild(pre);
            }
            return;
        }

        if (cachedVisualHtml === undefined) {
            diffWrap.textContent = 'यथादृश्य (Visual) अंतर व पूर्वावलोकन रेंडर हो रहा है...';
            try {
                const pair = await client.parseVisualComparison(
                    currentRealTitle,
                    loadedWikitext,
                    currentAnalysis.newWikitext,
                    currentAnalysis.revid
                );
                cachedVisualHtml = buildVisualDiffAndPreviewHtml(targetDoc, pair.oldHtml, pair.newHtml, {
                    templateRemoved: currentAnalysis.templateRemoved,
                    oldWikitext: loadedWikitext,
                    newWikitext: currentAnalysis.newWikitext
                });
            } catch (visErr) {
                diffWrap.textContent = 'यथादृश्य पूर्वावलोकन लोड करने में त्रुटि: ' + formatMwApiError(visErr);
                return;
            }
        }
        diffWrap.innerHTML = cachedVisualHtml;
        wireVisualSubtabs(diffWrap);
    }

    async function renderModalAnalysis(useRpFlag) {
        if (!loadedRev) return;
        saveBtn.disabled = true;
        cachedWikitextDiff = undefined;
        cachedVisualHtml = undefined;
        body.textContent = 'विकिटेक्स्ट विश्लेषण एवं अंतर लोड हो रहा है...';

        const analysis = consolidateDuplicateRefsInWikitext(loadedWikitext, 'url_and_sim', 0, 'if_clean', {
            useRpTemplate: Boolean(useRpFlag)
        });
        analysis.revid = loadedRev.revid;
        analysis.timestamp = loadedRev.timestamp;
        currentAnalysis = analysis;

        if (!analysis.changed) {
            body.textContent = useRpFlag
                ? 'विकिटेक्स्ट में {{rp}} मोड के बाद भी कोई एकीकरण योग्य द्विरुक्त सन्दर्भ परिवर्तन नहीं मिला।'
                : 'विकिटेक्स्ट में कोई एकीकरण योग्य द्विरुक्त सन्दर्भ परिवर्तन नहीं मिला (यदि सन्दर्भ भिन्न पृष्ठों पर हैं तो नीचे {{rp}} विकल्प चुनकर पुनः देखें)।';
            return;
        }

        body.innerHTML = '';
        const topBar = targetDoc.createElement('div');
        topBar.style.display = 'flex';
        topBar.style.justifyContent = 'space-between';
        topBar.style.alignItems = 'center';
        topBar.style.flexWrap = 'wrap';
        topBar.style.gap = '6px';
        topBar.style.marginBottom = '8px';

        const sumDiv = targetDoc.createElement('div');
        sumDiv.style.fontSize = '12px';
        const sumStrong = targetDoc.createElement('strong');
        sumStrong.textContent = 'संपादन सारांश: ';
        const sumCode = targetDoc.createElement('code');
        sumCode.textContent = buildFixEditSummary(analysis);
        sumDiv.appendChild(sumStrong);
        sumDiv.appendChild(sumCode);

        const modeTabs = targetDoc.createElement('div');
        modeTabs.className = 'drm-diff-mode-tabs';
        const wtBtn = targetDoc.createElement('button');
        wtBtn.type = 'button';
        wtBtn.className = 'mw-ui-button drm-diff-tab-btn drm-quickfix-tab-wikitext';
        wtBtn.textContent = 'विकिटेक्स्ट अंतर';
        const visBtn = targetDoc.createElement('button');
        visBtn.type = 'button';
        visBtn.className = 'mw-ui-button drm-diff-tab-btn drm-quickfix-tab-visual';
        visBtn.textContent = 'यथादृश्य अंतर एवं पूर्वावलोकन';
        modeTabs.appendChild(wtBtn);
        modeTabs.appendChild(visBtn);

        topBar.appendChild(sumDiv);
        topBar.appendChild(modeTabs);
        body.appendChild(topBar);

        if (Array.isArray(analysis.details) && analysis.details.length > 0) {
            const canonUpgrades = analysis.details.filter(function (d) { return d.canonicalUpgraded; }).length;
            const enrichedAll = [];
            for (let di = 0; di < analysis.details.length; di++) {
                const ef = analysis.details[di].enrichedFields || [];
                for (let ei = 0; ei < ef.length; ei++) {
                    if (enrichedAll.indexOf(ef[ei]) === -1) enrichedAll.push(ef[ei]);
                }
            }
            if (canonUpgrades > 0 || enrichedAll.length > 0) {
                const metaInfo = targetDoc.createElement('div');
                metaInfo.className = 'drm-quickfix-canonical-info';
                metaInfo.style.fontSize = '11.5px';
                metaInfo.style.color = '#5b21b6';
                metaInfo.style.background = '#f3e8ff';
                metaInfo.style.border = '1px solid #d8b4fe';
                metaInfo.style.borderRadius = '3px';
                metaInfo.style.padding = '4px 8px';
                metaInfo.style.marginBottom = '8px';
                const msgParts = [];
                if (canonUpgrades > 0) msgParts.push('प्रामाणिक सन्दर्भ चयन: ' + canonUpgrades + ' समूह');
                if (enrichedAll.length > 0) msgParts.push('समाहित मेटाडेटा: ' + enrichedAll.join(', '));
                metaInfo.textContent = msgParts.join(' • ');
                body.appendChild(metaInfo);
            }
        }

        const diffWrap = targetDoc.createElement('div');
        diffWrap.className = 'drm-quickfix-diff';
        body.appendChild(diffWrap);

        wtBtn.addEventListener('click', function () {
            activeViewMode = 'wikitext';
            _loadAndRenderActiveView(diffWrap, wtBtn, visBtn);
        });
        visBtn.addEventListener('click', function () {
            activeViewMode = 'visual';
            _loadAndRenderActiveView(diffWrap, wtBtn, visBtn);
        });

        await _loadAndRenderActiveView(diffWrap, wtBtn, visBtn);
        saveBtn.disabled = false;
    }

    rpChk.addEventListener('change', function () {
        renderModalAnalysis(rpChk.checked);
    });

    saveBtn.addEventListener('click', async function () {
        if (!currentAnalysis || !currentAnalysis.changed) return;
        saveBtn.disabled = true;
        saveBtn.textContent = 'सहेजा जा रहा है...';
        try {
            await client.saveFixedWikitextToPage(currentRealTitle, currentAnalysis);
            saveBtn.textContent = 'सहेजा गया';
            if (env && typeof env.notify === 'function') {
                env.notify('संशोधन सफलतापूर्वक सहेजा गया।', { type: 'success' });
            }
            setTimeout(function () {
                try {
                    overlay.remove();
                    if (typeof location !== 'undefined' && typeof location.reload === 'function') {
                        location.reload();
                    }
                } catch (e) {
                    // ignore in headless tests
                }
            }, 300);
        } catch (saveErr) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'संशोधन सहेजें';
            if (env && typeof env.notify === 'function') {
                env.notify('सहेजने में त्रुटि: ' + formatMwApiError(saveErr), { type: 'error' });
            }
        }
    });

    (async function () {
        try {
            const qData = await client.fetchPagesWikitextAndCats(targetTitle, {
                includeCategories: false,
                rvprop: 'content|ids|timestamp'
            });
            const page = (qData && qData.query && qData.query.pages) ? qData.query.pages[0] : null;
            if (!page || page.missing || !page.revisions || !page.revisions[0]) {
                body.textContent = 'पृष्ठ का विकिटेक्स्ट उपलब्ध नहीं है।';
                return;
            }
            currentRealTitle = page.title || targetTitle;
            loadedRev = page.revisions[0];
            loadedWikitext = (loadedRev.slots && loadedRev.slots.main) ? loadedRev.slots.main.content : '';
            rpChk.disabled = false;
            await renderModalAnalysis(false);
        } catch (err) {
            body.textContent = 'लोड करने में त्रुटि: ' + formatMwApiError(err);
        }
    })();
}

function _buildOnPageDuplicateTable(targetDoc, env, client, secDups, allDuplicates, pageName, pageTitleClean, templateAlreadyPresent, isGAFA) {
    const table = targetDoc.createElement('table');
    table.className = 'wikitable duplicate-references-table';
    const tbody = targetDoc.createElement('tbody');
    table.appendChild(tbody);

    const headerRow = targetDoc.createElement('tr');
    const headerCell = targetDoc.createElement('td');

    const titleStrong = targetDoc.createElement('strong');
    titleStrong.textContent = 'द्विरुक्त सन्दर्भ (' + secDups.length + ')';
    headerCell.appendChild(titleStrong);
    headerCell.appendChild(targetDoc.createTextNode(' '));

    const toggleSpan = targetDoc.createElement('span');
    toggleSpan.className = 'drm-onpage-toggle';
    const toggleLink = targetDoc.createElement('a');
    toggleLink.href = '#';
    toggleLink.textContent = 'छुपाएँ';
    toggleSpan.appendChild(targetDoc.createTextNode('['));
    toggleSpan.appendChild(toggleLink);
    toggleSpan.appendChild(targetDoc.createTextNode(']'));
    headerCell.appendChild(toggleSpan);

    const fixDirectLink = targetDoc.createElement('a');
    fixDirectLink.textContent = ' [सन्दर्भ एकीकृत करें] ';
    fixDirectLink.href = (env && env.util && typeof env.util.getUrl === 'function')
        ? env.util.getUrl('Special:BlankPage/DupRef', { targetpage: pageTitleClean, mode: 'fix' })
        : ('#Special:BlankPage/DupRef?targetpage=' + encodeURIComponent(pageTitleClean) + '&mode=fix');
    fixDirectLink.style.fontWeight = 'bold';
    headerCell.appendChild(fixDirectLink);

    const quickModalLink = targetDoc.createElement('a');
    quickModalLink.className = 'drm-onpage-quickfix-btn';
    quickModalLink.textContent = ' [यहीं प्रीव्यू एवं ठीक करें] ';
    quickModalLink.href = '#';
    quickModalLink.style.fontWeight = 'bold';
    quickModalLink.addEventListener('click', function (e) {
        e.preventDefault();
        _openInPlaceQuickFixModal(targetDoc, env, client, pageName, pageTitleClean);
    });
    headerCell.appendChild(quickModalLink);

    if (!templateAlreadyPresent && !isGAFA) {
        const addTemplateLink = targetDoc.createElement('a');
        addTemplateLink.textContent = ' [रखरखाव साँचा जोड़ें] ';
        addTemplateLink.href = '#';
        addTemplateLink.addEventListener('click', async function (e) {
            e.preventDefault();
            addTemplateLink.innerHTML = '<sup><small>[ प्रक्रिया जारी... ]</small></sup>';
            try {
                await client.tagPageWithDuplicateTemplate(pageName, allDuplicates);
                addTemplateLink.innerHTML = '<sup><small>[ पूर्ण ]</small></sup>';
                setTimeout(function () {
                    try {
                        if (typeof location !== 'undefined' && typeof location.reload === 'function') {
                            location.reload();
                        }
                    } catch (reloadErr) {
                        // ignore in headless test environments
                    }
                }, 500);
            } catch (err) {
                addTemplateLink.innerHTML = '<sup><small>[ त्रुटि ]</small></sup>';
                const errMsg = formatMwApiError(err);
                if (env && typeof env.notify === 'function') {
                    env.notify('साँचा जोड़ने में विफल: ' + errMsg, { type: 'error' });
                }
            }
        });
        headerCell.appendChild(addTemplateLink);
    }

    headerRow.appendChild(headerCell);
    tbody.appendChild(headerRow);

    const detailRows = [];

    secDups.forEach(function (item) {
        const row = targetDoc.createElement('tr');
        const cell = targetDoc.createElement('td');

        const reportLink = targetDoc.createElement('a');
        reportLink.href = 'https://hi.wikipedia.org/wiki/User_talk:विक्रम_प्रताप?action=edit&section=new&preloadtitle=' +
            encodeURIComponent('द्विरुक्त सन्दर्भ प्रबन्धक त्रुटि सूचना: ' + OPEN_LINK + pageTitleClean + CLOSE_LINK);
        reportLink.textContent = '[त्रुटि सूचित करें]';
        reportLink.style.marginRight = '8px';
        reportLink.style.fontSize = '11px';
        cell.appendChild(reportLink);

        if (item.url && /^https?:\/\//i.test(item.url)) {
            const urlLink = targetDoc.createElement('a');
            urlLink.className = 'drm-onpage-url';
            urlLink.href = item.url;
            urlLink.textContent = item.url;
            urlLink.target = '_blank';
            urlLink.rel = 'noopener noreferrer';
            urlLink.style.overflowWrap = 'anywhere';
            urlLink.style.wordBreak = 'break-all';
            cell.appendChild(urlLink);
        } else {
            const idCode = targetDoc.createElement('code');
            idCode.className = 'drm-onpage-url';
            idCode.textContent = item.key || item.url || '';
            idCode.style.overflowWrap = 'anywhere';
            idCode.style.wordBreak = 'break-all';
            cell.appendChild(idCode);
        }

        cell.appendChild(targetDoc.createTextNode(' — सन्दर्भ क्रमांक: '));

        item.refs.forEach(function (ref, index) {
            const link = targetDoc.createElement('a');
            link.href = '#' + ref.id;
            link.textContent = ref.num !== undefined ? String(ref.num) : String(ref.number);
            cell.appendChild(link);

            if (index > 0 && ref.simStr) {
                const simSpan = targetDoc.createElement('span');
                simSpan.textContent = ' (' + ref.simStr + ')';
                cell.appendChild(simSpan);
            }

            link.addEventListener('mouseover', function () {
                item.refs.forEach(function (r) {
                    const el = targetDoc.getElementById(r.id);
                    if (el) el.classList.add(r.id === ref.id ? 'duplicate-citation-hover' : 'duplicate-citation-highlight');
                });
            });

            link.addEventListener('mouseout', function () {
                item.refs.forEach(function (r) {
                    const el = targetDoc.getElementById(r.id);
                    if (el) el.classList.remove('duplicate-citation-hover', 'duplicate-citation-highlight');
                });
            });

            if (index < item.refs.length - 1) {
                cell.appendChild(targetDoc.createTextNode(', '));
            }
        });

        row.appendChild(cell);
        tbody.appendChild(row);
        detailRows.push(row);
    });

    let isCollapsed = false;
    toggleLink.addEventListener('click', function (e) {
        e.preventDefault();
        isCollapsed = !isCollapsed;
        detailRows.forEach(function (r) {
            r.style.display = isCollapsed ? 'none' : '';
        });
        toggleLink.textContent = isCollapsed ? 'दिखाएँ' : 'छुपाएँ';
    });

    return table;
}

async function initOnPageDuplicateChecker(doc, mwEnv, apiClient) {
    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    const env = mwEnv || (typeof mw !== 'undefined' ? mw : null);
    if (!targetDoc) return;

    const sections = findReferenceSections(targetDoc);
    if (sections.length === 0) return;

    const allDuplicates = extractDuplicatesFromDOM(targetDoc, 0);
    if (allDuplicates.length === 0) return;

    const client = apiClient || createMwApiClient(env, DRM_USER_AGENT);

    if (env && env.loader && typeof env.loader.load === 'function') {
        env.loader.load('mediawiki.diff.styles');
    }
    if (env && env.util && typeof env.util.addCSS === 'function') {
        env.util.addCSS(
            'li:target { border: 1px dotted red; padding: 2px; background-color: #ffcccc !important; }' +
            '.duplicate-citation-highlight { background-color: #e1eeff; }' +
            '.duplicate-citation-hover { background-color: #cce0ff; border: 1px dotted blue; }' +
            '.duplicate-references-table { width: 100%; max-width: 100%; table-layout: fixed; box-sizing: border-box; margin-top: 1em; margin-bottom: 1em; }' +
            '.duplicate-references-table td, .duplicate-references-table th { overflow-wrap: anywhere; word-wrap: break-word; min-width: 0; }' +
            '.duplicate-references-table .drm-onpage-url { overflow-wrap: anywhere; word-break: break-all; }' +
            '.drm-onpage-toggle { font-weight: normal; float: right; }' +
            '.drm-quickfix-overlay { position:fixed; inset:0; background:rgba(0,0,0,0.45); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px; }' +
            '.drm-quickfix-modal { background:#fff; border:1px solid #a2a9b1; border-radius:4px; max-width:900px; width:100%; max-height:85vh; display:flex; flex-direction:column; box-shadow:0 4px 16px rgba(0,0,0,0.2); }' +
            '.drm-quickfix-header { padding:10px 14px; background:#f8f9fa; border-bottom:1px solid #c8ccd1; display:flex; justify-content:space-between; align-items:center; gap:8px; }' +
            '.drm-quickfix-body { padding:12px 14px; overflow:auto; flex:1; }' +
            '.drm-quickfix-diff { max-height:55vh; overflow:auto; border:1px solid #c8ccd1; padding:6px; background:#fff; }' +
            '.drm-quickfix-diff table.diff { width:100%; font-size:12px; table-layout:fixed; word-wrap:break-word; overflow-wrap:anywhere; }' +
            '.drm-quickfix-diff table.diff td { overflow-wrap:anywhere; word-break:break-word; }' +
            '.drm-quickfix-footer { padding:10px 14px; background:#f8f9fa; border-top:1px solid #c8ccd1; display:flex; justify-content:flex-end; gap:8px; }' +
            VISUAL_PREVIEW_CSS
        );
    }

    const pageName = (env && env.config && typeof env.config.get === 'function')
        ? (env.config.get('wgPageName') || '')
        : '';
    const pageTitleClean = pageName.replace(/_/g, ' ');
    const pageCategories = (env && env.config && typeof env.config.get === 'function' && env.config.get('wgCategories')) || [];
    const templateAlreadyPresent = pageCategories.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
        pageCategories.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1 ||
        Boolean(targetDoc.querySelector('.box-Duplicated_citations, .ambox-Duplicated_citations, table.box-डुप्लिकेट_सन्दर्भ, table.box-द्विरुक्त_सन्दर्भ'));
    const isGAFA = pageCategories.indexOf('निर्वाचित लेख') !== -1 || pageCategories.indexOf('अच्छे लेख') !== -1;

    const dupsByList = new Map();
    for (let i = 0; i < allDuplicates.length; i++) {
        const dup = allDuplicates[i];
        const lIdx = typeof dup.listIndex === 'number' ? dup.listIndex : 0;
        if (!dupsByList.has(lIdx)) {
            dupsByList.set(lIdx, []);
        }
        dupsByList.get(lIdx).push(dup);
    }

    const reflistSectionCounts = new Map();
    for (let s = 0; s < sections.length; s++) {
        const reflistEl = sections[s].reflistEl;
        if (reflistEl) {
            reflistSectionCounts.set(reflistEl, (reflistSectionCounts.get(reflistEl) || 0) + 1);
        }
    }

    for (let s = 0; s < sections.length; s++) {
        const sec = sections[s];
        const secDups = dupsByList.get(sec.listIndex);
        if (!secDups || secDups.length === 0 || !sec.reflistEl) continue;

        const isSharedReflist = (reflistSectionCounts.get(sec.reflistEl) || 0) > 1;
        const insertTarget = (isSharedReflist && sec.olEl && sec.olEl.parentNode) ? sec.olEl : sec.reflistEl;
        if (!insertTarget || !insertTarget.parentNode) continue;

        const prevSib = insertTarget.previousElementSibling;
        if (prevSib && prevSib.classList && prevSib.classList.contains('duplicate-references-table')) {
            prevSib.remove();
        }

        const table = _buildOnPageDuplicateTable(
            targetDoc,
            env,
            client,
            secDups,
            allDuplicates,
            pageName,
            pageTitleClean,
            templateAlreadyPresent,
            isGAFA
        );
        insertTarget.parentNode.insertBefore(table, insertTarget);
    }
}

// @bundle-ignore-start
module.exports = {
    findReferenceSections,
    initOnPageDuplicateChecker
};
// @bundle-ignore-end
