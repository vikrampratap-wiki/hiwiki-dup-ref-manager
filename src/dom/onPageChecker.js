'use strict';

// @bundle-ignore-start
const { OPEN_LINK, CLOSE_LINK, DRM_USER_AGENT } = require('../core/constants');
const { extractRefListsFromDoc, extractDuplicatesFromDOM } = require('./domScanner');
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
            urlLink.href = item.url;
            urlLink.textContent = item.url;
            urlLink.target = '_blank';
            urlLink.rel = 'noopener noreferrer';
            cell.appendChild(urlLink);
        } else {
            const idCode = targetDoc.createElement('code');
            idCode.textContent = item.key || item.url || '';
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

    if (env && env.util && typeof env.util.addCSS === 'function') {
        env.util.addCSS(
            'li:target { border: 1px dotted red; padding: 2px; background-color: #ffcccc !important; }' +
            '.duplicate-citation-highlight { background-color: #e1eeff; }' +
            '.duplicate-citation-hover { background-color: #cce0ff; border: 1px dotted blue; }' +
            '.duplicate-references-table { width: 100%; margin-top: 1em; margin-bottom: 1em; }' +
            '.drm-onpage-toggle { font-weight: normal; float: right; }'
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
