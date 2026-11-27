'use strict';

// @bundle-ignore-start
const {
    DRM_USER_AGENT,
    OPEN_LINK,
    CLOSE_LINK,
    TARGET_CHECK_CATEGORIES
} = require('../core/constants');
const {
    applyDuplicateTemplateToWikitext,
    buildTagEditSummary
} = require('../core/templateOps');
const { buildFixEditSummary } = require('../core/wikitextFixer');
// @bundle-ignore-end

function _extractMwErrorObjInfo(obj) {
    if (!obj || typeof obj !== 'object') return '';
    if (obj.error && typeof obj.error === 'object') {
        if (obj.error.info) return String(obj.error.info);
        if (obj.error.code) return String(obj.error.code);
    }
    if (obj.edit && typeof obj.edit === 'object' && obj.edit.result && obj.edit.result !== 'Success') {
        if (obj.edit.info) return String(obj.edit.info);
        return 'संपादन परिणाम: ' + String(obj.edit.result);
    }
    if (typeof obj.info === 'string' && obj.info) return obj.info;
    if (typeof obj.message === 'string' && obj.message) return obj.message;
    if (typeof obj.textStatus === 'string' && obj.textStatus) {
        return obj.exception ? (obj.textStatus + ': ' + obj.exception) : obj.textStatus;
    }
    if (typeof obj.code === 'string' && obj.code) return obj.code;
    return '';
}

function formatMwApiError(err, details) {
    const detailInfo = _extractMwErrorObjInfo(details);

    if (err instanceof Error) {
        const baseMsg = err.message || 'अज्ञात त्रुटि';
        if (detailInfo && baseMsg.indexOf(detailInfo) === -1) {
            return baseMsg + ' (' + detailInfo + ')';
        }
        return baseMsg;
    }

    if (typeof err === 'string') {
        const trimmed = err.trim();
        if (detailInfo) {
            return trimmed && detailInfo.indexOf(trimmed) === -1
                ? trimmed + ': ' + detailInfo
                : detailInfo;
        }
        if (typeof details === 'string' && details.trim()) {
            return trimmed ? (trimmed + ': ' + details.trim()) : details.trim();
        }
        return trimmed || 'अज्ञात त्रुटि';
    }

    if (err && typeof err === 'object') {
        const errInfo = _extractMwErrorObjInfo(err);
        if (errInfo) {
            if (detailInfo && errInfo.indexOf(detailInfo) === -1) {
                return errInfo + ' (' + detailInfo + ')';
            }
            return errInfo;
        }
        if (detailInfo) return detailInfo;
        try {
            const json = JSON.stringify(err);
            if (json && json !== '{}') return json;
        } catch (e) {
            // ignore serialization failure
        }
        return 'अज्ञात API त्रुटि';
    }

    if (detailInfo) return detailInfo;
    if (err !== undefined && err !== null) {
        const s = String(err);
        if (s && s !== '[object Object]') return s;
    }
    return 'अज्ञात त्रुटि';
}

function _wrapMwDeferred(invokeFn) {
    return new Promise(function (resolve, reject) {
        let maybePromise;
        try {
            maybePromise = invokeFn();
        } catch (syncErr) {
            const formattedSync = formatMwApiError(syncErr);
            const wrappedSync = new Error(formattedSync);
            wrappedSync.rawError = syncErr;
            reject(wrappedSync);
            return;
        }

        if (!maybePromise || typeof maybePromise.then !== 'function') {
            resolve(maybePromise);
            return;
        }

        maybePromise.then(
            function (res) {
                resolve(res);
            },
            function (err, details) {
                const msg = formatMwApiError(err, details);
                const wrapped = new Error(msg);
                wrapped.code = typeof err === 'string'
                    ? err
                    : (err && err.error && err.error.code ? String(err.error.code) : '');
                wrapped.details = details !== undefined ? details : err;
                reject(wrapped);
            }
        );
    });
}

function createMwApiClient(mwEnv, userAgent) {
    const env = mwEnv || (typeof mw !== 'undefined' ? mw : null);
    const ua = (typeof userAgent === 'string' && userAgent.trim()) ? userAgent.trim() : DRM_USER_AGENT;
    let cachedApi = null;

    function getRawApi() {
        if (cachedApi) return cachedApi;
        if (!env || typeof env.Api !== 'function') {
            throw new Error('MediaWiki API (mw.Api) उपलब्ध नहीं है।');
        }
        cachedApi = new env.Api({
            ajax: {
                headers: {
                    'Api-User-Agent': ua
                }
            }
        });
        return cachedApi;
    }

    function get(params) {
        return _wrapMwDeferred(function () {
            return getRawApi().get(params);
        });
    }

    function post(params) {
        return _wrapMwDeferred(function () {
            return getRawApi().post(params);
        });
    }

    function postWithToken(tokenType, params) {
        return _wrapMwDeferred(function () {
            return getRawApi().postWithToken(tokenType, params);
        });
    }

    async function fetchSourceBatch(sourceType, options) {
        const opts = options || {};
        const nsVal = opts.ns !== undefined && opts.ns !== null ? String(opts.ns) : '0';
        const inputVal = String(opts.inputVal || '').split(OPEN_LINK).join('').split(CLOSE_LINK).join('').trim();
        const limitVal = parseInt(opts.limit, 10) || 50;
        const cont = opts.continueData || null;

        let params;
        let listKey;

        if (sourceType === 'dupcat1' || sourceType === 'dupcat2' || sourceType === 'cat') {
            let catTitle;
            if (sourceType === 'dupcat1') {
                catTitle = 'श्रेणी:डुप्लिकेट सन्दर्भों वाले सभी लेख';
            } else if (sourceType === 'dupcat2') {
                catTitle = 'श्रेणी:डुप्लीकेट सन्दर्भों वाले सभी लेख';
            } else {
                catTitle = (/^(?:श्रेणी|category):/i.test(inputVal)) ? inputVal : ('श्रेणी:' + inputVal);
            }
            params = {
                action: 'query',
                list: 'categorymembers',
                cmtitle: catTitle,
                cmnamespace: nsVal,
                cmlimit: limitVal
            };
            listKey = 'categorymembers';
        } else if (sourceType === 'dup_tpl' || sourceType === 'transclude') {
            const tplTitle = sourceType === 'dup_tpl'
                ? 'साँचा:Duplicated citations'
                : (inputVal.indexOf(':') === -1 ? ('साँचा:' + inputVal) : inputVal);
            params = {
                action: 'query',
                list: 'embeddedin',
                eititle: tplTitle,
                einamespace: nsVal,
                eilimit: limitVal
            };
            listKey = 'embeddedin';
        } else if (sourceType === 'allpages') {
            params = {
                action: 'query',
                list: 'allpages',
                apnamespace: nsVal,
                apfilterredir: 'nonredirects',
                aplimit: limitVal
            };
            // Always preserve apprefix across paginated batches
            if (inputVal) {
                params.apprefix = inputVal;
            }
            listKey = 'allpages';
        } else if (sourceType === 'random') {
            params = {
                action: 'query',
                list: 'random',
                rnnamespace: nsVal,
                rnfilterredir: 'nonredirects',
                rnlimit: limitVal
            };
            listKey = 'random';
        } else if (sourceType === 'backlinks') {
            params = {
                action: 'query',
                list: 'backlinks',
                bltitle: inputVal,
                blnamespace: nsVal,
                bllimit: limitVal
            };
            listKey = 'backlinks';
        } else if (sourceType === 'user') {
            params = {
                action: 'query',
                list: 'usercontribs',
                ucuser: inputVal,
                ucnamespace: nsVal,
                ucshow: 'new',
                uclimit: limitVal
            };
            listKey = 'usercontribs';
        } else {
            throw new Error('अमान्य पृष्ठ स्रोत प्रकार: ' + String(sourceType));
        }

        if (cont && sourceType !== 'random') {
            Object.assign(params, cont);
        }

        const resData = await get(params);
        const rows = (resData && resData.query && Array.isArray(resData.query[listKey]))
            ? resData.query[listKey]
            : [];
        const titles = rows.map(function (r) { return r.title; }).filter(Boolean);
        const nextContinue = (sourceType !== 'random' && resData && resData.continue) ? resData.continue : null;

        return {
            titles: titles,
            continueData: nextContinue,
            hasMore: Boolean(nextContinue),
            raw: resData
        };
    }

    async function fetchPagesWikitextAndCats(titles, options) {
        const opts = options || {};
        const includeCats = opts.includeCategories !== false;
        const params = {
            action: 'query',
            titles: titles,
            prop: includeCats ? ['revisions', 'categories'] : 'revisions',
            rvprop: opts.rvprop || 'content',
            rvslots: 'main',
            redirects: 1,
            formatversion: 2
        };
        if (includeCats) {
            params.clcategories = TARGET_CHECK_CATEGORIES;
            params.cllimit = 'max';
        }
        return Array.isArray(titles) ? post(params) : get(params);
    }

    async function parsePageHtmlAndCats(title) {
        return get({
            action: 'parse',
            page: title,
            prop: ['text', 'categories'],
            redirects: 1,
            formatversion: 2
        });
    }

    async function compareWikitext(title, newWikitext, revid) {
        const cmpParams = {
            action: 'compare',
            toslots: 'main',
            'totext-main': newWikitext,
            prop: 'diff',
            formatversion: 2
        };
        if (revid) {
            cmpParams.fromrev = revid;
        } else {
            cmpParams.fromtitle = title;
        }
        const cmpRes = await post(cmpParams);
        if (cmpRes && cmpRes.compare) {
            if (cmpRes.compare.body !== undefined) return cmpRes.compare.body;
            if (cmpRes.compare['*'] !== undefined) return cmpRes.compare['*'];
        }
        return '';
    }

    async function parseWikitextToHtml(title, wikitext, options) {
        const opts = options || {};
        let res;
        if (opts.oldid) {
            res = await get({
                action: 'parse',
                oldid: opts.oldid,
                prop: 'text',
                disablelimitreport: 1,
                disableeditsection: 1,
                formatversion: 2
            });
        } else {
            res = await post({
                action: 'parse',
                title: title || 'सैंडबॉक्स_परीक्षण',
                text: String(wikitext || ''),
                contentmodel: 'wikitext',
                prop: 'text',
                pst: 1,
                preview: 1,
                disablelimitreport: 1,
                disableeditsection: 1,
                formatversion: 2
            });
        }
        const parsed = res && res.parse && res.parse.text;
        if (typeof parsed === 'string') return parsed;
        if (parsed && typeof parsed['*'] === 'string') return parsed['*'];
        return '';
    }

    async function parseVisualComparison(title, origWikitext, newWikitext, revid) {
        const oldPromise = origWikitext
            ? parseWikitextToHtml(title, origWikitext)
            : (revid ? parseWikitextToHtml(title, '', { oldid: revid }) : Promise.resolve(''));
        const newPromise = parseWikitextToHtml(title, newWikitext);
        const pair = await Promise.all([oldPromise, newPromise]);
        return {
            oldHtml: pair[0],
            newHtml: pair[1]
        };
    }

    async function tagPageWithDuplicateTemplate(pageTitle, duplicateInfo) {
        const data = await get({
            action: 'query',
            prop: 'revisions',
            titles: pageTitle,
            rvprop: 'content|ids|timestamp',
            rvslots: 'main',
            redirects: 1,
            formatversion: 2
        });

        const page = (data && data.query && data.query.pages) ? data.query.pages[0] : null;
        if (!page || page.missing || !page.revisions || !page.revisions[0]) {
            throw new Error('पृष्ठ उपलब्ध नहीं है।');
        }

        const rev = page.revisions[0];
        const content = (rev.slots && rev.slots.main) ? rev.slots.main.content : '';
        const tplRes = applyDuplicateTemplateToWikitext(content, duplicateInfo);

        if (!tplRes.changed) {
            if (tplRes.reason === 'already_tagged') {
                throw new Error('इस पृष्ठ पर पहले से ही द्विरुक्त सन्दर्भ साँचा उपस्थित है।');
            }
            if (tplRes.reason === 'no_references_heading') {
                throw new Error('विकिटेक्स्ट में "== सन्दर्भ ==" अनुभाग शीर्षक प्राप्त नहीं हुआ।');
            }
            throw new Error('साँचा जोड़ने में असमर्थ।');
        }

        const editParams = {
            action: 'edit',
            title: page.title || pageTitle,
            text: tplRes.newWikitext,
            summary: buildTagEditSummary(duplicateInfo)
        };
        if (rev.revid) editParams.baserevid = rev.revid;
        if (rev.timestamp) editParams.basetimestamp = rev.timestamp;

        const editRes = await postWithToken('csrf', editParams);
        if (!editRes || !editRes.edit || editRes.edit.result !== 'Success') {
            throw new Error(formatMwApiError(editRes, editRes) || 'साँचा जोड़ने का संपादन विफल रहा।');
        }
        return editRes;
    }

    async function saveFixedWikitextToPage(pageTitle, analysisRes) {
        const editParams = {
            action: 'edit',
            title: pageTitle,
            text: analysisRes.newWikitext,
            summary: buildFixEditSummary(analysisRes),
            minor: false
        };
        if (analysisRes.revid) editParams.baserevid = analysisRes.revid;
        if (analysisRes.timestamp) editParams.basetimestamp = analysisRes.timestamp;

        const editRes = await postWithToken('csrf', editParams);
        if (!editRes || !editRes.edit || editRes.edit.result !== 'Success') {
            throw new Error(formatMwApiError(editRes, editRes) || 'संशोधन सहेजने का संपादन विफल रहा।');
        }
        return editRes;
    }

    return {
        get: get,
        post: post,
        postWithToken: postWithToken,
        fetchSourceBatch: fetchSourceBatch,
        fetchPagesWikitextAndCats: fetchPagesWikitextAndCats,
        parsePageHtmlAndCats: parsePageHtmlAndCats,
        compareWikitext: compareWikitext,
        parseWikitextToHtml: parseWikitextToHtml,
        parseVisualComparison: parseVisualComparison,
        tagPageWithDuplicateTemplate: tagPageWithDuplicateTemplate,
        saveFixedWikitextToPage: saveFixedWikitextToPage
    };
}

// @bundle-ignore-start
module.exports = {
    formatMwApiError,
    createMwApiClient
};
// @bundle-ignore-end
