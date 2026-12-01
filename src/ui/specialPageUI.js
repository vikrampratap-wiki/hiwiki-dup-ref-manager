'use strict';

// @bundle-ignore-start
const { DRM_USER_AGENT, OPEN_LINK, CLOSE_LINK } = require('../core/constants');
const { extractPrimaryTargetFromWikitext } = require('../core/urlAndIds');
const { extractDifferentiatingParams } = require('../core/differentiation');
const { extractUniqueRefBlocksFromWikitext } = require('../core/refParser');
const { hasDuplicateTemplate } = require('../core/templateOps');
const {
    consolidateDuplicateRefsInWikitext,
    buildFixEditSummary,
    buildFixShortNote
} = require('../core/wikitextFixer');
const { extractDuplicatesFromDOM } = require('../dom/domScanner');
const {
    ensurePreviewRefList,
    buildVisualDiffAndPreviewHtml,
    wireVisualSubtabs,
    VISUAL_PREVIEW_CSS
} = require('../dom/visualPreview');
const { formatMwApiError, createMwApiClient } = require('../mw/apiClient');
const { cleanWorklistLines, parseBoxALines } = require('./worklist');
const { createSpecialPageState } = require('./specialPageState');
// @bundle-ignore-end

function _fallbackHtmlEscape(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function initUnifiedDupRefUI(initialMode, env) {
    const win = (env && env.window) || (typeof window !== 'undefined' ? window : {});
    const doc = (env && env.document) || win.document || (typeof document !== 'undefined' ? document : null);
    const mwObj = (env && env.mw) || win.mw || (typeof mw !== 'undefined' ? mw : {});
    const $j = (env && env.jQuery) || win.jQuery || (typeof jQuery !== 'undefined' ? jQuery : null);

    if (!doc || !$j) return;

    const client = (env && env.apiClient) || createMwApiClient(mwObj, DRM_USER_AGENT);
    const state = createSpecialPageState();
    state.setActiveMode(initialMode);

    let isInitializing = true;
    let isProgrammaticSourceSwitch = false;
    let sourceTypeUserTouched = false;

    function esc(str) {
        if (mwObj && mwObj.html && typeof mwObj.html.escape === 'function') {
            return mwObj.html.escape(String(str === undefined || str === null ? '' : str));
        }
        return _fallbackHtmlEscape(str);
    }

    function notify(msg, opts) {
        if (mwObj && typeof mwObj.notify === 'function') {
            mwObj.notify(msg, opts);
        }
    }

    function getPageUrl(title, params) {
        if (mwObj && mwObj.util && typeof mwObj.util.getUrl === 'function') {
            return mwObj.util.getUrl(title, params);
        }
        return '/wiki/' + encodeURIComponent(String(title || ''));
    }

    function getParamVal(name) {
        if (mwObj && mwObj.util && typeof mwObj.util.getParamValue === 'function') {
            return mwObj.util.getParamValue(name);
        }
        return null;
    }

    function getCfg(key) {
        if (mwObj && mwObj.config && typeof mwObj.config.get === 'function') {
            return mwObj.config.get(key);
        }
        return null;
    }

    function createDomParser() {
        const ParserCtor = (env && env.DOMParser) || win.DOMParser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
        if (!ParserCtor) {
            throw new Error('DOMParser उपलब्ध नहीं है।');
        }
        return new ParserCtor();
    }

    if (mwObj && mwObj.loader && typeof mwObj.loader.load === 'function') {
        mwObj.loader.load('mediawiki.diff.styles');
    }
    if (mwObj && mwObj.util && typeof mwObj.util.addCSS === 'function') {
        mwObj.util.addCSS(
            '.drm-wrap { background:#fff; border:1px solid #a2a9b1; padding:18px; border-radius:4px; max-width:1040px; width:100%; box-sizing:border-box; font-family:sans-serif; color:#202122; }' +
            '.drm-tabs { display:flex; gap:6px; border-bottom:2px solid #c8ccd1; margin-bottom:14px; flex-wrap:wrap; }' +
            '.drm-tab-btn { padding:8px 16px; border:1px solid #c8ccd1; border-bottom:none; border-radius:4px 4px 0 0; background:#f8f9fa; color:#54595d; font-weight:bold; font-size:13px; cursor:pointer; margin-bottom:-2px; }' +
            '.drm-tab-btn.drm-tab-active { background:#fff; color:#3366cc; border-color:#3366cc; border-bottom:2px solid #fff; }' +
            '.drm-card { background:#f8f9fa; border:1px solid #c8ccd1; padding:12px 14px; border-radius:4px; margin-bottom:14px; }' +
            '.drm-card-title { font-weight:bold; font-size:13px; color:#202122; border-bottom:1px solid #eaecf0; padding-bottom:6px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }' +
            '.drm-row { display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end; }' +
            '.drm-label { display:block; font-size:12px; font-weight:bold; color:#54595d; margin-bottom:4px; }' +
            '.drm-input, .drm-select { width:100%; padding:5px 7px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; box-sizing:border-box; font-size:13px; }' +
            '.drm-results-table-wrap { width:100%; max-width:100%; overflow-x:auto; box-sizing:border-box; }' +
            '.drm-results-table { width:100% !important; max-width:100%; table-layout:fixed; border-collapse:collapse; margin:0; font-size:13px; box-sizing:border-box; }' +
            '.drm-results-table th, .drm-results-table td { overflow-wrap:anywhere; word-wrap:break-word; vertical-align:top; min-width:0; box-sizing:border-box; }' +
            '.drm-results-title-cell a { overflow-wrap:anywhere; word-wrap:break-word; }' +
            '.drm-results-details-cell ul { margin:0; padding-left:18px; min-width:0; max-width:100%; }' +
            '.drm-results-details-cell li, .drm-results-details-cell label { overflow-wrap:anywhere; word-wrap:break-word; max-width:100%; line-height:1.45; }' +
            '.drm-detail-url, .drm-results-details-cell a, .drm-results-details-cell code { overflow-wrap:anywhere; word-break:break-all; }' +
            '.drm-diff-cell { background:#f8f9fa !important; padding:10px !important; max-width:100%; min-width:0; }' +
            '.drm-diff-header { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #c8ccd1; font-size:12px; }' +
            '.drm-diff-header code { overflow-wrap:anywhere; word-break:break-word; }' +
            '.drm-diff-scroll { max-height:400px; overflow:auto; width:100%; max-width:100%; box-sizing:border-box; background:#fff; border:1px solid #c8ccd1; padding:6px; border-radius:3px; }' +
            '.drm-diff-scroll table.diff { width:100%; margin:0; font-size:12px; table-layout:fixed; word-wrap:break-word; overflow-wrap:anywhere; }' +
            '.drm-diff-scroll table.diff td { overflow-wrap:anywhere; word-break:break-word; }' +
            VISUAL_PREVIEW_CSS
        );
    }

    doc.title = 'द्विरुक्त सन्दर्भ प्रबन्धक - विकिपीडिया';
    $j('#firstHeading').text('द्विरुक्त सन्दर्भ प्रबन्धक (परीक्षण, टैगिंग एवं एकीकरण)');

    const html = '<div class="drm-wrap">' +

        '<p style="margin-top:0; margin-bottom:12px; font-size:13px; line-height:1.5;">यह एकीकृत उपकरण लेखों में द्विरुक्त सन्दर्भों की <strong>जाँच एवं साँचा टैगिंग</strong> तथा मानक नामित सन्दर्भों (<code>&lt;ref name="..." /&gt;</code>) में <strong>एकीकरण एवं निस्तारण</strong> दोनों कार्य एक ही स्थान पर करता है। <code>wikipedia.org</code> की प्राथमिक कड़ियों वाले सन्दर्भों को दोनों मोड में स्वतः बाहर रखा जाता है।</p>' +

        '<div id="drm-tabs" class="drm-tabs">' +
        '<button type="button" id="drm-tab-scan" class="drm-tab-btn" data-mode="scan">१. परीक्षण एवं साँचा टैगिंग (Scanner)</button>' +
        '<button type="button" id="drm-tab-fix" class="drm-tab-btn" data-mode="fix">२. सन्दर्भ एकीकरण एवं निस्तारण (Fixer)</button>' +
        '<button type="button" id="drm-tab-sandbox" class="drm-tab-btn" data-mode="sandbox">३. कस्टम विकिटेक्स्ट सैंडबॉक्स (Sandbox)</button>' +
        '</div>' +

        '<div class="drm-card">' +
        '<div class="drm-card-title">' +
        '<span>प्रथम चरण: पृष्ठ स्रोत एवं क्रमिक चयन</span>' +
        '<button id="drm-reset-pagination" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer; display:none;">लोड क्रम रीसेट करें</button>' +
        '</div>' +

        '<div class="drm-row">' +
        '<div style="width:150px;">' +
        '<label class="drm-label">नामस्थान:</label>' +
        '<select id="drm-ns" class="drm-select">' +
        '<option value="0" selected>मुख्य (लेख - 0)</option>' +
        '<option value="2">सदस्य (User - 2)</option>' +
        '<option value="4">विकिपीडिया (Project - 4)</option>' +
        '<option value="100">प्रवेशद्वार (Portal - 100)</option>' +
        '</select>' +
        '</div>' +

        '<div style="flex:1.4; min-width:220px;">' +
        '<label class="drm-label">पृष्ठ स्रोत:</label>' +
        '<select id="drm-source-type" class="drm-select">' +
        '<option value="dupcat1">श्रेणी:डुप्लिकेट सन्दर्भों वाले सभी लेख (मुख्य)</option>' +
        '<option value="dupcat2">श्रेणी:डुप्लीकेट सन्दर्भों वाले सभी लेख (वैकल्पिक)</option>' +
        '<option value="dup_tpl">साँचा:Duplicated citations से जुड़े पृष्ठ</option>' +
        '<option value="allpages">नामस्थान के पृष्ठ (वर्णक्रमानुसार)</option>' +
        '<option value="random">नामस्थान के यादृच्छिक पृष्ठ</option>' +
        '<option value="cat">अन्य निर्दिष्ट श्रेणी से</option>' +
        '<option value="transclude">अन्य निर्दिष्ट साँचे से जुड़े पृष्ठ</option>' +
        '<option value="backlinks">निर्दिष्ट पृष्ठ से संबद्ध कड़ियाँ</option>' +
        '<option value="user">सदस्य द्वारा निर्मित पृष्ठ</option>' +
        '</select>' +
        '</div>' +

        '<div id="drm-source-input-wrap" style="flex:1.1; min-width:180px; display:none;">' +
        '<label id="drm-source-input-label" class="drm-label">नाम दर्ज करें:</label>' +
        '<input type="text" id="drm-source-input" class="drm-input" placeholder="नाम दर्ज करें..." />' +
        '</div>' +

        '<div style="width:95px;">' +
        '<label class="drm-label">बैच संख्या:</label>' +
        '<select id="drm-limit" class="drm-select">' +
        '<option value="25">25 पृष्ठ</option>' +
        '<option value="50" selected>50 पृष्ठ</option>' +
        '<option value="100">100 पृष्ठ</option>' +
        '<option value="250">250 पृष्ठ</option>' +
        '<option value="500">500 पृष्ठ</option>' +
        '</select>' +
        '</div>' +

        '<div>' +
        '<button id="drm-fetch-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:6px 14px; cursor:pointer; font-weight:bold;">सूची (2A) में जोड़ें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-pagination-status" style="font-size:12px; color:#14866d; font-weight:bold; margin-top:8px; display:none;"></div>' +
        '</div>' +

        '<div class="drm-card" style="background:#fcfcfc;">' +
        '<div class="drm-card-title">' +
        '<span>द्वितीय चरण: साझा कार्य-सूची (बॉक्स 2A एवं 2B)</span>' +
        '<div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">' +
        '<button id="drm-quick-random" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">50 यादृच्छिक लेख जोड़ें</button>' +
        '<button id="drm-load-my-next" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">मेरे निर्मित लेख जोड़ें</button>' +
        '<button id="drm-clean-btn" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">सूची स्वच्छ करें</button>' +
        '<button id="drm-clear-both-btn" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">दोनों बॉक्स रिक्त करें</button>' +
        '</div>' +
        '</div>' +

        '<div style="display:flex; gap:14px; flex-wrap:wrap;">' +
        '<div style="flex:1.2; min-width:300px;">' +
        '<div style="display:flex; justify-content:space-between; font-size:12px; font-weight:bold; margin-bottom:4px; color:#14866d;">' +
        '<span>बॉक्स 2A: सक्रिय कार्य-सूची</span>' +
        '<span>पृष्ठ: <b id="drm-count-a">0</b> (सत्र में पठित: <b id="drm-seen-count">0</b>)</span>' +
        '</div>' +
        '<textarea id="drm-input-a" rows="8" style="width:100%; font-family:monospace; font-size:13px; padding:8px; box-sizing:border-box; border:1px solid #a2a9b1; border-radius:3px;" placeholder="यहाँ पृष्ठों के नाम दर्ज करें अथवा प्रथम चरण से लोड करें..."></textarea>' +
        '</div>' +

        '<div style="flex:1; min-width:280px;">' +
        '<div style="display:flex; justify-content:space-between; font-size:12px; font-weight:bold; margin-bottom:4px; color:#54595d;">' +
        '<span>बॉक्स 2B: पूर्ण, स्वच्छ अथवा छोड़े गए पृष्ठ</span>' +
        '<span>पृष्ठ: <b id="drm-count-b">0</b></span>' +
        '</div>' +
        '<textarea id="drm-input-b" rows="7" readonly style="width:100%; font-family:monospace; font-size:12px; padding:8px; box-sizing:border-box; border:1px solid #c8ccd1; background:#f8f9fa; color:#54595d; border-radius:3px;" placeholder="निस्तारित अथवा स्वच्छ पृष्ठ कारण सहित यहाँ स्थानांतरित होंगे..."></textarea>' +
        '<div style="margin-top:5px; display:flex; gap:6px;">' +
        '<button id="drm-restore-b" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer;">पुनः 2A में भेजें</button>' +
        '<button id="drm-clear-b" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer; margin-left:auto;">केवल 2B रिक्त करें</button>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div>' +

        '<div class="drm-card" style="background:#eaecf0;">' +
        '<div class="drm-card-title" style="border-bottom-color:#c8ccd1;">' +
        '<span id="drm-step3-title">तृतीय चरण: संचालन मापदंड एवं नियंत्रण</span>' +
        '</div>' +

        '<div style="display:flex; align-items:center; gap:16px; flex-wrap:wrap; font-size:13px; margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid #d5d8dc;">' +
        '<label style="font-weight:bold;">न्यूनतम पाठ समानता: ' +
        '<select id="drm-min-sim" style="padding:3px 6px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="0" selected>0 प्रतिशत (समान विशिष्ट URL एवं तार्किक सुरक्षा)</option>' +
        '<option value="50">50 प्रतिशत</option>' +
        '<option value="75">75 प्रतिशत</option>' +
        '<option value="90">90 प्रतिशत</option>' +
        '</select>' +
        '</label>' +

        '<label style="font-weight:bold;">समयांतराल (Delay): ' +
        '<input type="number" id="drm-delay" value="4" min="1" max="120" style="width:52px; padding:3px; margin:0 4px; text-align:center; border:1px solid #a2a9b1; border-radius:3px;" /> सेकंड' +
        '</label>' +

        '<label style="cursor:pointer;">' +
        '<input type="checkbox" id="drm-auto-clear-done" /> संपादन पूर्ण होने पर पृष्ठ को तालिका से स्वतः हटाएँ' +
        '</label>' +
        '</div>' +

        '<div id="drm-panel-scan">' +
        '<div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap; font-size:13px; margin-bottom:8px;">' +
        '<label style="font-weight:bold;">निस्यंदन विधि: ' +
        '<select id="drm-filter-type" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="exact_parallel" selected>पूर्ण सटीक निस्यंदन (बैच + 6x समानांतर परीक्षण)</option>' +
        '<option value="wikitext_fast">त्वरित विकिटेक्स्ट निस्यंदन</option>' +
        '</select>' +
        '</label>' +

        '<button id="drm-prefilter-btn" type="button" class="mw-ui-button" style="background:#eaf3ff; border-color:#3366cc; color:#3366cc; font-weight:bold; padding:4px 12px; cursor:pointer;">द्विरुक्त सन्दर्भ छन्नी चलाएँ</button>' +

        '<label style="font-weight:bold;">टैगिंग मोड: ' +
        '<select id="drm-scan-op-mode" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="scan" selected>केवल परीक्षण एवं प्रतिवेदन (समीक्षा उपरांत टैग करें)</option>' +
        '<option value="autotag">स्वचालित टैगिंग (Duplicated citations स्वतः जोड़ें)</option>' +
        '</select>' +
        '</label>' +
        '</div>' +

        '<div style="display:flex; align-items:center; gap:18px; flex-wrap:wrap; font-size:13px; margin-bottom:10px;">' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-skip-tagged" checked /> पूर्व से टैग किए गए तथा निर्वाचित/अच्छे लेखों को छोड़ दें</label>' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-keep-only-dups" checked /> बॉक्स 2A में केवल द्विरुक्त सन्दर्भ युक्त लेख रखें</label>' +
        '</div>' +

        '<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">' +
        '<button id="drm-scan-start-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:7px 18px; cursor:pointer; font-weight:bold;">परीक्षण / टैगिंग प्रारंभ करें</button>' +
        '<button id="drm-tag-all-btn" type="button" class="mw-ui-button" style="padding:7px 14px; cursor:pointer; font-weight:bold; background:#fef6e7; border-color:#ac6600; color:#ac6600; display:none;">सभी चिह्नित पृष्ठों में क्रमशः साँचा जोड़ें</button>' +
        '<button id="drm-switch-to-fix-btn" type="button" class="mw-ui-button" style="padding:7px 12px; cursor:pointer; font-size:12px;">बॉक्स 2A के पृष्ठ एकीकरण मोड में खोलें</button>' +
        '<button id="drm-copy-report-btn" type="button" class="mw-ui-button" style="padding:7px 12px; cursor:pointer; font-size:12px; margin-left:auto; display:none;">विकिटेक्स्ट प्रतिवेदन कॉपी करें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-panel-fix" style="display:none;">' +
        '<div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap; font-size:13px; margin-bottom:8px;">' +
        '<label style="font-weight:bold;">संचालन मोड: ' +
        '<select id="drm-fix-op-mode" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="review" selected>समीक्षा मोड (तालिका में अंतर देखकर सहेजें)</option>' +
        '<option value="autosave">स्वचालित संपादन मोड (सन्दर्भ एकीकृत कर स्वतः सहेजें)</option>' +
        '</select>' +
        '</label>' +

        '<label style="font-weight:bold;">एकीकरण नियम: ' +
        '<select id="drm-match-rule" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="url_and_sim" selected>समान विशिष्ट URL एवं तार्किक पैरामीटर मिलान (मानक)</option>' +
        '<option value="exact_only">केवल शत-प्रतिशत समान विकिटेक्स्ट सामग्री (कठोर)</option>' +
        '</select>' +
        '</label>' +
        '</div>' +

        '<div style="display:flex; align-items:center; gap:18px; flex-wrap:wrap; font-size:13px; margin-bottom:10px;">' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-remove-tpl" checked /> एकीकरण होने पर रखरखाव साँचा स्वतः हटाएँ</label>' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-remove-tpl-if-clean" /> यदि कोई द्विरुक्त शेष न हो तो भी साँचा हटाएँ</label>' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-use-rp" /> भिन्न पृष्ठों वाले समान स्रोत को <code>{{rp}}</code> साँचे से जोड़ें (वैकल्पिक)</label>' +
        '</div>' +

        '<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">' +
        '<button id="drm-fix-start-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:7px 18px; cursor:pointer; font-weight:bold;">एकीकरण प्रक्रिया प्रारंभ करें</button>' +
        '<button id="drm-save-all-btn" type="button" class="mw-ui-button" style="padding:7px 14px; cursor:pointer; font-weight:bold; background:#e8f2f8; border-color:#3366cc; color:#3366cc; display:none;">सभी परीक्षित संशोधनों को क्रमशः सहेजें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-panel-sandbox" style="display:none;">' +
        '<p style="margin:0 0 8px 0; font-size:12px; color:#54595d;">किसी भी लेख का कच्चा विकिटेक्स्ट यहाँ पेस्ट करें और बिना किसी विकिपिडिया संपादन के ऑफ़लाइन परीक्षण करें:</p>' +
        '<div style="display:flex; gap:12px; flex-wrap:wrap; margin-bottom:8px;">' +
        '<div style="flex:1; min-width:280px;">' +
        '<label class="drm-label">इनपुट विकिटेक्स्ट:</label>' +
        '<textarea id="drm-sandbox-input" rows="7" style="width:100%; font-family:monospace; font-size:12px; padding:8px; box-sizing:border-box; border:1px solid #a2a9b1; border-radius:3px;" placeholder="यहाँ <ref>...</ref> युक्त विकिटेक्स्ट पेस्ट करें..."></textarea>' +
        '</div>' +
        '<div style="flex:1; min-width:280px;">' +
        '<label class="drm-label">परिणाम (एकीकृत विकिटेक्स्ट):</label>' +
        '<textarea id="drm-sandbox-output" rows="7" readonly style="width:100%; font-family:monospace; font-size:12px; padding:8px; box-sizing:border-box; border:1px solid #c8ccd1; background:#f8f9fa; border-radius:3px;" placeholder="परीक्षण के बाद नया विकिटेक्स्ट यहाँ दिखेगा..."></textarea>' +
        '</div>' +
        '</div>' +
        '<div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">' +
        '<button id="drm-sandbox-run-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:6px 16px; cursor:pointer; font-weight:bold;">सैंडबॉक्स परीक्षण चलाएँ</button>' +
        '<button id="drm-sandbox-copy-btn" type="button" class="mw-ui-button" style="padding:6px 12px; cursor:pointer;" disabled>परिणाम कॉपी करें</button>' +
        '<button id="drm-sandbox-visual-btn" type="button" class="mw-ui-button" style="padding:6px 12px; cursor:pointer; background:#eaf3ff; border-color:#3366cc; color:#3366cc;">विकिटेक्स्ट + यथादृश्य पूर्वावलोकन देखें</button>' +
        '<label style="cursor:pointer; font-size:12px;"><input type="checkbox" id="drm-sandbox-use-rp" /> <code>{{rp}}</code> साँचा मोड</label>' +
        '<span id="drm-sandbox-stats" style="font-size:12px; color:#54595d;"></span>' +
        '</div>' +
        '<div id="drm-sandbox-visual-wrap" style="display:none; margin-top:10px; border:1px solid #a2a9b1; border-radius:4px; background:#fff; padding:10px;">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #c8ccd1;">' +
        '<strong>सैंडबॉक्स यथादृश्य अंतर एवं पूर्वावलोकन (Visual Diff &amp; Preview)</strong>' +
        '<button type="button" id="drm-sandbox-visual-close-btn" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer;">बंद करें</button>' +
        '</div>' +
        '<div id="drm-sandbox-visual-content" style="max-height:460px; overflow:auto;"></div>' +
        '</div>' +
        '</div>' +

        '<div style="margin-top:8px;">' +
        '<button id="drm-stop-btn" type="button" class="mw-ui-button mw-ui-destructive" style="padding:7px 18px; cursor:pointer; font-weight:bold; display:none;">प्रक्रिया रोकें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-stats" style="margin-bottom:14px; display:none; padding:10px 14px; background:#f8f9fa; border:1px solid #c8ccd1; border-radius:4px; font-size:13px;">' +
        '<div style="display:flex; justify-content:space-between; margin-bottom:6px; flex-wrap:wrap; gap:6px;">' +
        '<span><strong>प्रगति:</strong> कुल: <b id="drm-stat-total">0</b> | परीक्षित: <b id="drm-stat-done">0</b> | <span style="color:#3366cc;">कार्यवाही योग्य: <b id="drm-stat-found">0</b></span> | <span style="color:#14866d;">पूर्ण/सहेजे गए: <b id="drm-stat-saved">0</b></span> | <span style="color:#54595d;">स्वच्छ/अपरिवर्तित: <b id="drm-stat-clean">0</b></span></span>' +
        '<strong id="drm-stat-percent" style="color:#3366cc;">0%</strong>' +
        '</div>' +
        '<div style="width:100%; background:#eaecf0; height:8px; border-radius:4px; overflow:hidden;">' +
        '<div id="drm-stat-bar" style="width:0%; background:#3366cc; height:100%; transition:width 0.2s;"></div>' +
        '</div>' +
        '</div>' +

        '<div id="drm-results-wrap" style="margin-bottom:14px; display:none;">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">' +
        '<div style="font-weight:bold; font-size:14px;">सन्दर्भ परीक्षण, एकीकरण एवं निस्तारण विवरण तालिका:</div>' +
        '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
        '<button id="drm-clear-done-rows-btn" type="button" class="mw-ui-button" style="padding:4px 10px; font-size:12px; cursor:pointer;" disabled>पूर्ण प्रविष्टियाँ हटाएँ</button>' +
        '<button id="drm-clear-table-btn" type="button" class="mw-ui-button" style="padding:4px 10px; font-size:12px; cursor:pointer;" disabled>पूरी तालिका साफ़ करें</button>' +
        '</div>' +
        '</div>' +
        '<div class="drm-results-table-wrap">' +
        '<table class="wikitable drm-results-table" style="width:100%; table-layout:fixed; margin:0; font-size:13px;">' +
        '<thead>' +
        '<tr style="background:#eaecf0;">' +
        '<th style="width:17%;">पृष्ठ शीर्षक</th>' +
        '<th style="width:48%;">विवरण (द्विरुक्त URL अथवा एकीकृत सन्दर्भ)</th>' +
        '<th style="width:13%; text-align:center;">साँचा / स्थिति</th>' +
        '<th style="width:22%; text-align:center;">कार्यवाही</th>' +
        '</tr>' +
        '</thead>' +
        '<tbody id="drm-results-tbody"></tbody>' +
        '</table>' +
        '</div>' +
        '</div>' +

        '<div>' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">' +
        '<div style="font-weight:bold; font-size:12px; color:#54595d;">प्रणाली लॉग:</div>' +
        '<button id="drm-clear-log-btn" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer;">प्रणाली लॉग साफ़ करें</button>' +
        '</div>' +
        '<div id="drm-log" style="background:#fff; border:1px solid #c8ccd1; padding:10px; max-height:240px; overflow-y:auto; font-family:monospace; font-size:12px; line-height:1.5; border-radius:3px;">' +
        '<em style="color:#72777d;">कार्यवाही का विवरण यहाँ प्रदर्शित होगा...</em>' +
        '</div>' +
        '</div>' +

        '</div>';

    $j('#mw-content-text').html(html);

    function logMsg(msg, color) {
        const $log = $j('#drm-log');
        $log.find('em').remove();
        $log.append($j('<div>').css({ color: color || '#202122', marginBottom: '4px' }).html(msg));
        if ($log.length && $log[0]) {
            $log.scrollTop($log[0].scrollHeight);
        }
    }

    const DRAFT_STORAGE_KEY = 'drm_hiwiki_draft_v1';

    function saveDraftToSession() {
        try {
            const store = (env && env.sessionStorage) || win.sessionStorage;
            if (!store || typeof store.setItem !== 'function') return;
            store.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
                boxA: $j('#drm-input-a').val() || '',
                boxB: $j('#drm-input-b').val() || '',
                mode: state.activeMode,
                useRp: $j('#drm-use-rp').is(':checked') || $j('#drm-sandbox-use-rp').is(':checked')
            }));
        } catch (e) {
            // ignore storage quota/security errors
        }
    }

    function clearDraftFromSession() {
        try {
            const store = (env && env.sessionStorage) || win.sessionStorage;
            if (store && typeof store.removeItem === 'function') {
                store.removeItem(DRAFT_STORAGE_KEY);
            }
        } catch (e) {
            // ignore
        }
    }

    function loadDraftFromSession() {
        try {
            const store = (env && env.sessionStorage) || win.sessionStorage;
            if (!store || typeof store.getItem !== 'function') return null;
            const raw = store.getItem(DRAFT_STORAGE_KEY);
            if (!raw) return null;
            return JSON.parse(raw);
        } catch (e) {
            return null;
        }
    }

    function updateCounts() {
        const countA = ($j('#drm-input-a').val() || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).length;
        const countB = ($j('#drm-input-b').val() || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).length;
        $j('#drm-count-a').text(countA);
        $j('#drm-count-b').text(countB);
        $j('#drm-seen-count').text(state.globalSeenPages.size);
        if (!isInitializing) {
            saveDraftToSession();
        }
    }

    function removeDiffRowFor($row) {
        const $next = $row.next('tr.drm-diff-row');
        if ($next.length) $next.remove();
    }

    function removeResultRowAndDiff($row) {
        removeDiffRowFor($row);
        $row.remove();
    }

    function updateControlsState() {
        const $tbody = $j('#drm-results-tbody');
        const totalRows = $tbody.find('tr.drm-result-row').length;
        const doneRows = $tbody.find('tr.drm-result-row[data-done="1"]').length;
        const pendingFixRows = $tbody.find('tr.drm-result-row[data-row-type="fix"][data-done="0"] .drm-single-save-btn:not(:disabled)').length;
        const pendingScanRows = $tbody.find('tr.drm-result-row[data-row-type="scan"][data-done="0"] .drm-single-tag-btn').length;

        $j('#drm-clear-done-rows-btn').prop('disabled', state.isBusy || doneRows === 0);
        $j('#drm-clear-table-btn').prop('disabled', state.isBusy || totalRows === 0);
        $j('#drm-clear-log-btn').prop('disabled', state.isBusy);
        $j('#drm-prefilter-btn, #drm-scan-start-btn, #drm-fix-start-btn').prop('disabled', state.isBusy);

        $j('#drm-results-wrap').toggle(totalRows > 0);
        $j('#drm-save-all-btn').toggle(!state.isBusy && state.activeMode === 'fix' && pendingFixRows > 0);
        $j('#drm-tag-all-btn').toggle(!state.isBusy && state.activeMode === 'scan' && pendingScanRows > 0);
        $j('#drm-copy-report-btn').toggle(state.activeMode === 'scan' && Object.keys(state.scanResultsStore).length > 0);
    }

    function setBusyState(busyFlag) {
        state.isBusy = busyFlag;
        if (busyFlag) {
            $j('#drm-stop-btn').show().prop('disabled', false).text('प्रक्रिया रोकें');
        } else {
            $j('#drm-stop-btn').hide();
        }
        updateControlsState();
    }

    function switchMode(mode) {
        if (state.isBusy) {
            notify('कृपया चल रही प्रक्रिया समाप्त होने या रुकने की प्रतीक्षा करें।', { type: 'warn' });
            return;
        }
        state.setActiveMode(mode);
        $j('.drm-tab-btn').removeClass('drm-tab-active');
        $j('#drm-tab-' + state.activeMode).addClass('drm-tab-active');

        if (state.activeMode === 'scan') {
            $j('#drm-panel-scan').show();
            $j('#drm-panel-fix').hide();
            $j('#drm-panel-sandbox').hide();
            $j('#drm-step3-title').text('तृतीय चरण: परीक्षण एवं साँचा टैगिंग नियंत्रण');
            if (!sourceTypeUserTouched && $j('#drm-source-type').val() === 'dupcat1' && !state.loaderPagination.queryKey) {
                isProgrammaticSourceSwitch = true;
                $j('#drm-source-type').val('allpages').trigger('change');
                isProgrammaticSourceSwitch = false;
            }
        } else if (state.activeMode === 'sandbox') {
            $j('#drm-panel-scan').hide();
            $j('#drm-panel-fix').hide();
            $j('#drm-panel-sandbox').show();
            $j('#drm-step3-title').text('तृतीय चरण: कस्टम विकिटेक्स्ट सैंडबॉक्स (ड्राई-रन परीक्षण)');
        } else {
            $j('#drm-panel-scan').hide();
            $j('#drm-panel-sandbox').hide();
            $j('#drm-panel-fix').show();
            $j('#drm-step3-title').text('तृतीय चरण: सन्दर्भ एकीकरण एवं निस्तारण नियंत्रण');
            if (!sourceTypeUserTouched && $j('#drm-source-type').val() === 'allpages' && !state.loaderPagination.queryKey) {
                isProgrammaticSourceSwitch = true;
                $j('#drm-source-type').val('dupcat1').trigger('change');
                isProgrammaticSourceSwitch = false;
            }
        }
        if (!isInitializing) {
            saveDraftToSession();
        }
        updateControlsState();
    }

    $j('.drm-tab-btn').on('click', function () {
        switchMode($j(this).attr('data-mode'));
    });

    $j('#drm-switch-to-fix-btn').on('click', function () {
        switchMode('fix');
        notify('एकीकरण मोड सक्रिय किया गया। अब बॉक्स 2A के पृष्ठों पर एकीकरण प्रारंभ कर सकते हैं।', { type: 'success' });
    });

    $j('#drm-source-type').on('change', function () {
        if (!isInitializing && !isProgrammaticSourceSwitch) {
            sourceTypeUserTouched = true;
        }
        const type = $j(this).val();
        const $wrap = $j('#drm-source-input-wrap');
        const $lbl = $j('#drm-source-input-label');
        const $inp = $j('#drm-source-input');

        if (type === 'dupcat1' || type === 'dupcat2' || type === 'dup_tpl' || type === 'random') {
            $wrap.hide();
        } else {
            $wrap.show();
            if (type === 'allpages') {
                $lbl.text('प्रारंभिक अक्षर (वैकल्पिक):');
                $inp.val('').attr('placeholder', 'उदाहरण: अ, भा अथवा रिक्त छोड़ें...');
            } else if (type === 'cat') {
                $lbl.text('श्रेणी का नाम:');
                $inp.val('').attr('placeholder', 'उदाहरण: भारत के राज्य');
            } else if (type === 'transclude') {
                $lbl.text('साँचे का नाम:');
                $inp.val('').attr('placeholder', 'उदाहरण: Cite web');
            } else if (type === 'backlinks') {
                $lbl.text('पृष्ठ का नाम:');
                $inp.val('').attr('placeholder', 'उदाहरण: भारत');
            } else if (type === 'user') {
                $lbl.text('सदस्य नाम:');
                $inp.val(getCfg('wgUserName') || '').attr('placeholder', 'सदस्य का नाम');
            }
        }

        state.resetLoaderPagination();
        $j('#drm-fetch-btn').text('सूची (2A) में जोड़ें');
        $j('#drm-pagination-status').hide();
    });

    switchMode(state.activeMode);
    isProgrammaticSourceSwitch = true;
    $j('#drm-source-type').trigger('change');
    isProgrammaticSourceSwitch = false;
    isInitializing = false;

    const urlTarget = getParamVal('targetpage');
    const restoredDraft = loadDraftFromSession();
    if (urlTarget) {
        $j('#drm-input-a').val(urlTarget);
        updateCounts();
    } else if (restoredDraft) {
        if (restoredDraft.boxA) $j('#drm-input-a').val(restoredDraft.boxA);
        if (restoredDraft.boxB) $j('#drm-input-b').val(restoredDraft.boxB);
        if (typeof restoredDraft.useRp === 'boolean') {
            $j('#drm-use-rp, #drm-sandbox-use-rp').prop('checked', restoredDraft.useRp);
        }
        if (restoredDraft.mode && !getParamVal('mode')) {
            switchMode(restoredDraft.mode);
        }
        updateCounts();
    }

    $j('#drm-input-a').on('input', updateCounts);

    $j('#drm-min-sim').on('change', function () {
        const changed = state.setMinSimPct($j(this).val());
        if (changed) {
            updateControlsState();
        }
    });

    function appendTitlesToBoxA(titles, skipSeenCheck) {
        const existingList = ($j('#drm-input-a').val() || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        const existingSet = new Set(existingList);
        let added = 0;

        for (let i = 0; i < titles.length; i++) {
            const t = String(titles[i] || '').trim();
            if (!t) continue;
            if (!skipSeenCheck && state.globalSeenPages.has(t)) continue;
            if (!existingSet.has(t)) {
                existingList.push(t);
                existingSet.add(t);
                state.globalSeenPages.add(t);
                added++;
            }
        }
        $j('#drm-input-a').val(existingList.join('\n'));
        updateCounts();
        return added;
    }

    function removeTitleFromBoxA(inputTitle, resolvedTitle) {
        const normInput = state.normalizeTitleKey(inputTitle);
        const normResolved = state.normalizeTitleKey(resolvedTitle);
        const filtered = ($j('#drm-input-a').val() || '').split('\n').filter(function (line) {
            const cl = line.split(OPEN_LINK).join('').split(CLOSE_LINK).join('').trim();
            if (!cl) return false;
            const normCl = state.normalizeTitleKey(cl);
            return (!normInput || normCl !== normInput) && (!normResolved || normCl !== normResolved);
        });
        $j('#drm-input-a').val(filtered.join('\n'));
        updateCounts();
    }

    function moveTitleToBoxB(title, note, removeFromA, originalInputTitle) {
        state.globalSeenPages.add(title);
        if (removeFromA) {
            removeTitleFromBoxA(originalInputTitle || title, title);
        }
        const currB = ($j('#drm-input-b').val() || '').split('\n').filter(Boolean);
        currB.push(title + ' [' + note + ']');
        $j('#drm-input-b').val(currB.join('\n'));
        updateCounts();
    }

    $j('#drm-reset-pagination').on('click', function () {
        state.resetAllPagination();
        $j('#drm-fetch-btn').text('सूची (2A) में जोड़ें');
        $j('#drm-load-my-next').text('मेरे निर्मित लेख जोड़ें');
        $j('#drm-pagination-status').hide();
        $j(this).hide();
        updateCounts();
        notify('लोड क्रम एवं सत्र इतिहास प्रारंभ से रीसेट कर दिया गया है।', { type: 'success' });
    });

    $j('#drm-fetch-btn').on('click', async function () {
        const sourceType = $j('#drm-source-type').val();
        const nsVal = $j('#drm-ns').val();
        const inputVal = ($j('#drm-source-input').val() || '').split(OPEN_LINK).join('').split(CLOSE_LINK).join('').trim();
        const limitVal = parseInt($j('#drm-limit').val(), 10) || 50;

        if ((sourceType === 'cat' || sourceType === 'transclude' || sourceType === 'backlinks' || sourceType === 'user') && !inputVal) {
            notify('कृपया आवश्यक नाम दर्ज करें।', { type: 'warn' });
            $j('#drm-source-input').focus();
            return;
        }

        const currentKey = sourceType + '::' + nsVal + '::' + inputVal.toLowerCase();
        if (sourceType !== 'random' && state.loaderPagination.queryKey !== currentKey) {
            state.resetLoaderPagination();
            state.loaderPagination.queryKey = currentKey;
        }

        const $btn = $j(this);
        $btn.prop('disabled', true).text('लोड हो रहा है...');

        try {
            const batchRes = await client.fetchSourceBatch(sourceType, {
                ns: nsVal,
                inputVal: inputVal,
                limit: limitVal,
                continueData: state.loaderPagination.continueData
            });

            state.loaderPagination.continueData = batchRes.continueData;
            state.loaderPagination.hasMore = batchRes.hasMore;

            if (batchRes.titles.length > 0) {
                state.loaderPagination.batchCount++;
                const added = appendTitlesToBoxA(batchRes.titles, false);
                state.loaderPagination.totalLoaded += added;
                $j('#drm-reset-pagination').show();
                const $st = $j('#drm-pagination-status').show();

                if (sourceType === 'random') {
                    $btn.prop('disabled', false).text('अगले यादृच्छिक पृष्ठ जोड़ें');
                    $st.text('बैच ' + state.loaderPagination.batchCount + ' पूर्ण: ' + added + ' नए पृष्ठ जोड़े गए।');
                } else if (state.loaderPagination.hasMore) {
                    $btn.prop('disabled', false).text('अगले पृष्ठ जोड़ें (बैच ' + (state.loaderPagination.batchCount + 1) + ')');
                    $st.text('बैच ' + state.loaderPagination.batchCount + ' पूर्ण (' + added + ' नए पृष्ठ, कुल: ' + state.loaderPagination.totalLoaded + ')। आगे के पृष्ठ उपलब्ध हैं।');
                } else {
                    $btn.prop('disabled', false).text('सभी पृष्ठ लोड हो चुके हैं');
                    $st.text('सभी उपलब्ध पृष्ठ लोड हो चुके हैं (कुल लोड: ' + state.loaderPagination.totalLoaded + ')।');
                }
                notify(added + ' नए पृष्ठ बॉक्स 2A में जोड़े गए।', { type: 'success' });
            } else {
                $btn.prop('disabled', false).text('सूची (2A) में जोड़ें');
                notify('इस स्रोत में आगे कोई पृष्ठ उपलब्ध नहीं है।', { type: 'warn' });
            }
        } catch (err) {
            $btn.prop('disabled', false).text('सूची (2A) में जोड़ें');
            notify('पृष्ठ लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-quick-random').on('click', async function () {
        const $btn = $j(this).prop('disabled', true).text('लोड हो रहा है...');
        try {
            const batchRes = await client.fetchSourceBatch('random', {
                ns: $j('#drm-ns').val(),
                limit: 50
            });
            const added = appendTitlesToBoxA(batchRes.titles, false);
            $j('#drm-reset-pagination').show();
            notify(added + ' नए यादृच्छिक पृष्ठ जोड़े गए।', { type: 'success' });
        } catch (err) {
            notify('यादृच्छिक पृष्ठ लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
        $btn.prop('disabled', false).text('50 यादृच्छिक लेख जोड़ें');
    });

    $j('#drm-load-my-next').on('click', async function () {
        const userName = getCfg('wgUserName');
        if (!userName) {
            notify('कृपया अपने निर्मित लेख लोड करने के लिए लॉग-इन करें।', { type: 'warn' });
            return;
        }

        const $btn = $j(this);
        const nsVal = $j('#drm-ns').val();
        const limitVal = parseInt($j('#drm-limit').val(), 10) || 50;

        if (state.myContribsPagination.ns !== nsVal) {
            state.resetMyContribsPagination();
            state.myContribsPagination.ns = nsVal;
        }
        if (!state.myContribsPagination.hasMore && state.myContribsPagination.batchCount > 0) {
            notify('आपके द्वारा निर्मित सभी पृष्ठ लोड हो चुके हैं।', { type: 'warn' });
            return;
        }

        $btn.prop('disabled', true).text('लोड हो रहा है...');
        try {
            const batchRes = await client.fetchSourceBatch('user', {
                ns: nsVal,
                inputVal: userName,
                limit: limitVal,
                continueData: state.myContribsPagination.continueData
            });

            state.myContribsPagination.continueData = batchRes.continueData;
            state.myContribsPagination.hasMore = batchRes.hasMore;

            if (batchRes.titles.length > 0) {
                state.myContribsPagination.batchCount++;
                const added = appendTitlesToBoxA(batchRes.titles, false);
                $j('#drm-reset-pagination').show();
                $btn.prop('disabled', false).text(
                    state.myContribsPagination.hasMore
                        ? ('आगे के लेख जोड़ें (बैच ' + (state.myContribsPagination.batchCount + 1) + ')')
                        : 'सभी निर्मित लेख लोड हुए'
                );
                notify(added + ' नए लेख जोड़े गए।', { type: 'success' });
            } else {
                $btn.prop('disabled', false).text('मेरे निर्मित लेख जोड़ें');
                notify('कोई नया निर्मित पृष्ठ नहीं मिला।', { type: 'warn' });
            }
        } catch (err) {
            $btn.prop('disabled', false).text('मेरे निर्मित लेख जोड़ें');
            notify('लेख लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-clean-btn').on('click', function () {
        const cleaned = cleanWorklistLines($j('#drm-input-a').val() || '');
        $j('#drm-input-a').val(cleaned.join('\n'));
        updateCounts();
    });

    $j('#drm-clear-both-btn').on('click', function () {
        $j('#drm-input-a').val('');
        $j('#drm-input-b').val('');
        updateCounts();
        clearDraftFromSession();
    });

    $j('#drm-restore-b').on('click', function () {
        const lines = ($j('#drm-input-b').val() || '').split('\n').map(function (s) {
            return s.replace(/\s*\[[^\]]*\]$/, '').trim();
        }).filter(Boolean);
        if (!lines.length) {
            notify('बॉक्स 2B रिक्त है।', { type: 'warn' });
            return;
        }
        const count = appendTitlesToBoxA(lines, true);
        $j('#drm-input-b').val('');
        updateCounts();
        notify(count + ' पृष्ठ पुनः बॉक्स 2A में भेजे गए।', { type: 'success' });
    });

    $j('#drm-clear-b').on('click', function () {
        $j('#drm-input-b').val('');
        updateCounts();
    });

    $j('#drm-stop-btn').on('click', function () {
        state.isStopRequested = true;
        $j(this).prop('disabled', true).text('रोका जा रहा है...');
    });

    $j('#drm-clear-done-rows-btn').on('click', function () {
        const $doneRows = $j('#drm-results-tbody tr.drm-result-row[data-done="1"]');
        const count = $doneRows.length;
        const doneTitles = [];
        $doneRows.each(function () {
            const $r = $j(this);
            const t = $r.attr('data-title');
            if (t) doneTitles.push(t);
            removeResultRowAndDiff($r);
        });
        state.removeDoneResultEntries(doneTitles);
        updateControlsState();
        if (count > 0) notify(count + ' पूर्ण प्रविष्टियाँ तालिका से हटाई गईं।', { type: 'success' });
    });

    $j('#drm-clear-table-btn').on('click', function () {
        $j('#drm-results-tbody').empty();
        state.clearAllResults();
        updateControlsState();
        notify('विवरण तालिका पूरी तरह साफ़ कर दी गई है।', { type: 'success' });
    });

    $j('#drm-clear-log-btn').on('click', function () {
        $j('#drm-log').html('<em style="color:#72777d;">प्रणाली लॉग साफ़ कर दिया गया है...</em>');
    });

    function copyTextWithFallback(text, successMsg) {
        const nav = (env && env.navigator) || win.navigator || (typeof navigator !== 'undefined' ? navigator : null);
        const okMsg = successMsg || 'विकिटेक्स्ट प्रतिवेदन कॉपी कर लिया गया है।';

        function tryTextareaCopy() {
            try {
                const ta = doc.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                doc.body.appendChild(ta);
                ta.select();
                const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
                ta.remove();
                return Boolean(ok);
            } catch (e) {
                return false;
            }
        }

        if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
            nav.clipboard.writeText(text).then(function () {
                notify(okMsg, { type: 'success' });
            }).catch(function () {
                if (tryTextareaCopy()) {
                    notify(okMsg, { type: 'success' });
                } else {
                    notify('क्लिपबोर्ड पर कॉपी करने में त्रुटि हुई।', { type: 'error' });
                }
            });
            return;
        }

        if (tryTextareaCopy()) {
            notify(okMsg, { type: 'success' });
        } else {
            notify('क्लिपबोर्ड पर कॉपी करने में त्रुटि हुई।', { type: 'error' });
        }
    }

    function _runSafeFixAnalysis(wikitext, matchRule, minSimPct, removeTpl, removeTplIfClean, useRp, selectedClusterIndices) {
        const opts = { useRpTemplate: Boolean(useRp) };
        if (selectedClusterIndices !== undefined) {
            opts.selectedClusterIndices = selectedClusterIndices;
        }
        // Safe template removal: never pass 'always'; remove on 0 merges only if removeTplIfClean is checked,
        // or when merges/collapses occurred and removeTpl is checked (both strictly gated by !hasRemainingDuplicates).
        let analysis = consolidateDuplicateRefsInWikitext(
            wikitext,
            matchRule,
            minSimPct,
            removeTplIfClean ? 'if_clean' : false,
            opts
        );
        if (!removeTplIfClean && removeTpl && (analysis.mergedCount > 0 || analysis.collapsedRepeatCount > 0 || analysis.cleanedCiteEchoCount > 0) && !analysis.hasRemainingDuplicates) {
            analysis = consolidateDuplicateRefsInWikitext(wikitext, matchRule, minSimPct, 'if_clean', opts);
        }
        return analysis;
    }

    $j('#drm-use-rp').on('change', function () {
        $j('#drm-sandbox-use-rp').prop('checked', $j(this).is(':checked'));
        if (!isInitializing) saveDraftToSession();
    });

    $j('#drm-sandbox-use-rp').on('change', function () {
        $j('#drm-use-rp').prop('checked', $j(this).is(':checked'));
        if (!isInitializing) saveDraftToSession();
    });

    function _executeSandboxRun() {
        const inputText = $j('#drm-sandbox-input').val() || '';
        if (!inputText.trim()) {
            notify('कृपया परीक्षण के लिए विकिटेक्स्ट दर्ज करें।', { type: 'warn' });
            $j('#drm-sandbox-input').focus();
            return null;
        }
        const matchRule = $j('#drm-match-rule').val() || 'url_and_sim';
        let minSimPct = parseInt($j('#drm-min-sim').val(), 10);
        if (isNaN(minSimPct)) minSimPct = 0;
        const removeTpl = $j('#drm-remove-tpl').is(':checked');
        const removeTplIfClean = $j('#drm-remove-tpl-if-clean').is(':checked');
        const useRp = $j('#drm-sandbox-use-rp').is(':checked');

        const res = _runSafeFixAnalysis(inputText, matchRule, minSimPct, removeTpl, removeTplIfClean, useRp);
        $j('#drm-sandbox-output').val(res.newWikitext);
        $j('#drm-sandbox-copy-btn').prop('disabled', !res.changed);
        if (res.changed) {
            const extraNotes = [];
            if (Array.isArray(res.details)) {
                let upgradedCount = 0;
                const enrichedList = [];
                for (let di = 0; di < res.details.length; di++) {
                    const dd = res.details[di];
                    if (dd.canonicalUpgraded) upgradedCount++;
                    if (Array.isArray(dd.enrichedFields)) {
                        for (let ei = 0; ei < dd.enrichedFields.length; ei++) {
                            if (enrichedList.indexOf(dd.enrichedFields[ei]) === -1) {
                                enrichedList.push(dd.enrichedFields[ei]);
                            }
                        }
                    }
                }
                if (upgradedCount > 0) {
                    extraNotes.push('प्रामाणिक चयन: ' + upgradedCount);
                }
                if (enrichedList.length > 0) {
                    extraNotes.push('समाहित मेटाडेटा: ' + enrichedList.join(', '));
                }
            }
            const extraHtml = extraNotes.length > 0
                ? ' | <span style="color:#5b21b6; font-size:12px;">' + esc(extraNotes.join(' • ')) + '</span>'
                : '';
            $j('#drm-sandbox-stats').html(
                '<span style="color:#14866d; font-weight:bold;">' + esc(buildFixShortNote(res)) + '</span>' +
                extraHtml +
                ' | <small>सारांश: <code>' + esc(buildFixEditSummary(res)) + '</code></small>'
            );
        } else {
            $j('#drm-sandbox-stats').html('<span style="color:#54595d;">कोई द्विरुक्त सन्दर्भ परिवर्तन नहीं मिला।</span>');
        }
        return { inputText: inputText, res: res };
    }

    $j('#drm-sandbox-run-btn').on('click', function () {
        $j('#drm-sandbox-visual-wrap').hide();
        _executeSandboxRun();
    });

    $j('#drm-sandbox-visual-btn').on('click', async function () {
        const runData = _executeSandboxRun();
        if (!runData) return;

        const $btn = $j(this);
        const $wrap = $j('#drm-sandbox-visual-wrap');
        const $content = $j('#drm-sandbox-visual-content');
        $btn.prop('disabled', true).text('पूर्वावलोकन लोड हो रहा है...');
        $wrap.show();
        $content.html('<div style="padding:10px; color:#54595d;">विकिपिडिया पार्सर से यथादृश्य पूर्वावलोकन तैयार किया जा रहा है...</div>');

        try {
            const oldPreviewWt = ensurePreviewRefList(runData.inputText);
            const newPreviewWt = ensurePreviewRefList(runData.res.newWikitext);
            const pair = await client.parseVisualComparison('सैंडबॉक्स_परीक्षण', oldPreviewWt, newPreviewWt);
            const visHtml = buildVisualDiffAndPreviewHtml(doc, pair.oldHtml, pair.newHtml, {
                templateRemoved: runData.res.templateRemoved,
                oldWikitext: runData.inputText,
                newWikitext: runData.res.newWikitext
            });
            $content.html(visHtml);
            wireVisualSubtabs(doc.getElementById('drm-sandbox-visual-content'));
        } catch (err) {
            $content.html('<div style="padding:10px; color:#d33;">यथादृश्य पूर्वावलोकन लोड करने में त्रुटि: ' + esc(formatMwApiError(err)) + '</div>');
        } finally {
            $btn.prop('disabled', false).text('विकिटेक्स्ट + यथादृश्य पूर्वावलोकन देखें');
        }
    });

    $j('#drm-sandbox-visual-close-btn').on('click', function () {
        $j('#drm-sandbox-visual-wrap').hide();
    });

    $j('#drm-sandbox-copy-btn').on('click', function () {
        const outText = $j('#drm-sandbox-output').val() || '';
        if (!outText) return;
        copyTextWithFallback(outText, 'सैंडबॉक्स परिणामी विकिटेक्स्ट कॉपी कर लिया गया है।');
    });

    $j('#drm-copy-report-btn').on('click', function () {
        const keys = Object.keys(state.scanResultsStore);
        if (!keys.length) return;
        const lines = keys.map(function (t) {
            return '* ' + OPEN_LINK + t + CLOSE_LINK + ' — (' + state.scanResultsStore[t].duplicateInfo.length + ' द्विरुक्त सन्दर्भ)';
        });
        const report = '== द्विरुक्त सन्दर्भों वाले लेख ==\n' + lines.join('\n');
        copyTextWithFallback(report);
    });

    function buildDoneCell(pageTitle, doneText) {
        const diffUrl = getPageUrl(pageTitle, { diff: 'cur', oldid: 'prev' });
        return '<span style="color:#14866d; font-weight:bold;">' + esc(doneText) + '</span><br/>' +
            '<small><a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a></small><br/>' +
            '<button type="button" class="mw-ui-button drm-remove-row-btn" style="margin-top:4px; padding:2px 8px; font-size:11px; cursor:pointer;">हटाएँ</button>';
    }

    function upsertTableRow(pageTitle, rowType, detailsHtml, statusHtml, actionHtml, isDone) {
        if (isDone && $j('#drm-auto-clear-done').is(':checked')) {
            return;
        }
        const $tbody = $j('#drm-results-tbody');
        const targetKey = state.normalizeTitleKey(pageTitle);
        $tbody.find('tr.drm-result-row').filter(function () {
            return state.normalizeTitleKey($j(this).attr('data-title')) === targetKey;
        }).each(function () {
            removeResultRowAndDiff($j(this));
        });

        const $row = $j('<tr>')
            .addClass('drm-result-row')
            .attr('data-title', pageTitle)
            .attr('data-row-type', rowType)
            .attr('data-done', isDone ? '1' : '0')
            .append(
                $j('<td class="drm-results-title-cell">').html('<a href="' + esc(getPageUrl(pageTitle)) + '" target="_blank" style="font-weight:bold;">' + esc(pageTitle) + '</a>'),
                $j('<td class="drm-results-details-cell">').html(detailsHtml),
                $j('<td style="text-align:center;">').html(statusHtml),
                $j('<td style="text-align:center;">').html(actionHtml)
            );

        $tbody.append($row);
        updateControlsState();
    }

    function addScanResultRow(pageTitle, duplicateInfo, statusInfo) {
        let detailsHtml = '<ul style="margin:0; padding-left:18px;">';
        for (let i = 0; i < duplicateInfo.length; i++) {
            const d = duplicateInfo[i];
            const refBadges = d.refs.map(function (r, idx) {
                const refNum = r.num !== undefined ? r.num : r.number;
                const simText = idx > 0 && r.simStr ? (' <small style="color:#14866d;">(' + esc(r.simStr) + ')</small>') : '';
                return '<b>[' + esc(refNum) + ']</b>' + simText;
            }).join(', ');
            const labelHtml = (d.url && /^https?:\/\//i.test(d.url))
                ? '<a class="drm-detail-url" href="' + esc(d.url) + '" target="_blank" rel="noopener noreferrer" style="overflow-wrap:anywhere; word-break:break-all;">' + esc(d.url) + '</a>'
                : '<code class="drm-detail-url" style="overflow-wrap:anywhere; word-break:break-all;">' + esc(d.key || d.url || '') + '</code>';
            const lowSimWarn = (state.currentMinSimPct === 0 && typeof d.minSim === 'number' && d.minSim < 40)
                ? ' <span class="drm-lowsim-warn" style="color:#ac6600; background:#fef6e7; border:1px solid #fc3; border-radius:2px; padding:1px 5px; font-size:11px; font-weight:bold;">⚠ कम समानता (' + esc(d.minSim) + '%)</span>'
                : '';
            detailsHtml += '<li style="margin-bottom:4px; overflow-wrap:anywhere; word-wrap:break-word;">' + labelHtml + ' — क्रमांक: ' + refBadges + lowSimWarn + '</li>';
        }
        detailsHtml += '</ul>';

        const isDone = Boolean(statusInfo.taggedNow || statusInfo.alreadyTagged || statusInfo.isGAFA);
        const statusHtml = statusInfo.taggedNow
            ? '<span style="color:#14866d; font-weight:bold;">साँचा जोड़ा गया</span>'
            : (statusInfo.alreadyTagged
                ? '<span style="color:#72777d;">पूर्व से टैग</span>'
                : (statusInfo.isGAFA ? '<span style="color:#ac6600;">निर्वाचित/अच्छा</span>' : '<span style="color:#d33;">टैग लंबित</span>'));

        let actionHtml;
        if (statusInfo.taggedNow) {
            actionHtml = buildDoneCell(pageTitle, 'साँचा जोड़ा गया');
        } else if (statusInfo.alreadyTagged || statusInfo.isGAFA) {
            actionHtml = '<button type="button" class="mw-ui-button drm-remove-row-btn" style="padding:2px 8px; font-size:11px; cursor:pointer;">हटाएँ</button>';
        } else {
            actionHtml = '<div style="display:flex; flex-direction:column; gap:4px; align-items:center;">' +
                '<button type="button" class="mw-ui-button mw-ui-progressive drm-single-tag-btn" style="padding:4px 10px; font-size:12px; cursor:pointer; width:100%;">साँचा जोड़ें</button>' +
                '<button type="button" class="mw-ui-button drm-remove-row-btn" style="padding:2px 8px; font-size:11px; cursor:pointer;">हटाएँ</button>' +
                '</div>';
        }

        upsertTableRow(pageTitle, 'scan', detailsHtml, statusHtml, actionHtml, isDone);
    }

    function buildFixDetailsHtml(res, isSavedNow) {
        if (res.details && res.details.length > 0) {
            let detailsHtml = '<ul style="margin:0; padding-left:18px;">';
            for (let i = 0; i < res.details.length; i++) {
                const d = res.details[i];
                const cIdx = typeof d.clusterIndex === 'number' ? d.clusterIndex : i;
                const isChecked = d.selected !== false;
                const chkHtml = isSavedNow
                    ? ''
                    : '<input type="checkbox" class="drm-cluster-chk" data-cluster-index="' + esc(cIdx) + '"' + (isChecked ? ' checked' : '') + ' style="margin-right:5px; cursor:pointer;" />';
                const rpBadge = d.isRpCluster ? ' <span style="color:#3366cc; font-size:11px; font-weight:bold;">({{rp}})</span>' : '';
                const ldrBadge = d.isLdrMatch ? ' <span style="color:#14866d; font-size:11px; font-weight:bold;">(LDR)</span>' : '';
                const canonicalBadge = d.canonicalUpgraded
                    ? ' <span class="drm-canonical-badge" style="color:#5b21b6; background:#f3e8ff; border:1px solid #c4b5fd; border-radius:2px; padding:0 4px; font-size:11px; font-weight:bold;" title="सबसे उचित और मानक सन्दर्भ को मुख्य चुना गया">(प्रामाणिक चयन)</span>'
                    : '';
                const citeEchoBadge = d.cleanedCiteEcho
                    ? ' <span class="drm-cite-echo-badge" style="color:#14866d; font-size:11px; font-weight:bold;" title="सन्दर्भ के भीतर दोहराया गया HTML cite टैग हटाया गया">(दोहराया &lt;cite&gt; साफ़)</span>'
                    : '';
                const enrichedBadge = (Array.isArray(d.enrichedFields) && d.enrichedFields.length > 0)
                    ? ' <span class="drm-enriched-badge" style="color:#14866d; font-size:11px; font-weight:bold;" title="अन्य सन्दर्भ से सुरक्षित समाहित पैरामीटर">(+समाहित: ' + esc(d.enrichedFields.join(', ')) + ')</span>'
                    : '';
                const minSimVal = typeof d.minSimPct === 'number' ? d.minSimPct : null;
                const effectiveMinSim = typeof res.minSimPct === 'number' ? res.minSimPct : state.currentMinSimPct;
                const simWarnBadge = (effectiveMinSim === 0 && minSimVal !== null && minSimVal < 40)
                    ? ' <span class="drm-lowsim-warn" style="color:#ac6600; background:#fef6e7; border:1px solid #fc3; border-radius:2px; padding:1px 5px; font-size:11px; font-weight:bold;">⚠ कम समानता (' + esc(minSimVal) + '%)</span>'
                    : '';
                detailsHtml += '<li style="' + (isChecked ? '' : 'opacity:0.55; ') + 'margin-bottom:4px; overflow-wrap:anywhere; word-wrap:break-word;"><label style="cursor:pointer; overflow-wrap:anywhere; word-wrap:break-word;">' +
                    chkHtml + '<code style="overflow-wrap:anywhere; word-break:break-all;">name="' + esc(d.refName) + '"</code> — ' + d.count + ' सन्दर्भ एकीकृत (<span class="drm-detail-url" style="overflow-wrap:anywhere; word-break:break-all;">' + esc(d.url) + '</span>)' +
                    rpBadge + ldrBadge + canonicalBadge + citeEchoBadge + enrichedBadge + simWarnBadge + '</label></li>';
            }
            if (res.collapsedRepeatCount > 0) {
                detailsHtml += '<li>' + res.collapsedRepeatCount + ' लगातार दोहराए गए नामित सन्दर्भ टैग हटाए गए</li>';
            }
            if (res.cleanedCiteEchoCount > 0) {
                detailsHtml += '<li>' + res.cleanedCiteEchoCount + ' सन्दर्भों से दोहराया गया &lt;cite&gt; HTML साँचा साफ़ किया गया</li>';
            }
            detailsHtml += '</ul>';
            return detailsHtml;
        }
        const extraNotes = [];
        if (res.collapsedRepeatCount > 0) {
            extraNotes.push(res.collapsedRepeatCount + ' लगातार दोहराए गए नामित सन्दर्भ टैग हटाए गए');
        }
        if (res.cleanedCiteEchoCount > 0) {
            extraNotes.push(res.cleanedCiteEchoCount + ' सन्दर्भों से दोहराया गया &lt;cite&gt; HTML साँचा साफ़ किया गया');
        }
        if (extraNotes.length > 0) {
            return '<span>' + extraNotes.join('; ') + '</span>';
        }
        return '<span>कोई द्विरुक्त सन्दर्भ नहीं (केवल रखरखाव साँचा विलोपन)</span>';
    }

    function addFixResultRow(pageTitle, res, isSavedNow) {
        const detailsHtml = buildFixDetailsHtml(res, isSavedNow);

        const statusHtml = res.templateRemoved
            ? '<span style="color:#14866d; font-weight:bold;">साँचा हटाया गया</span>'
            : '<span style="color:#72777d;">लागू नहीं</span>';

        const canSave = Boolean(res.changed);
        const actionHtml = isSavedNow
            ? buildDoneCell(pageTitle, 'संशोधन सहेजा गया')
            : '<div style="display:flex; flex-direction:column; gap:4px; align-items:center;">' +
              '<button type="button" class="mw-ui-button mw-ui-progressive drm-single-save-btn"' + (canSave ? '' : ' disabled') + ' style="padding:4px 10px; font-size:12px; cursor:pointer; width:100%;">संशोधन सहेजें</button>' +
              '<div style="display:flex; gap:4px; width:100%; justify-content:center; flex-wrap:wrap;">' +
              '<button type="button" class="mw-ui-button drm-diff-preview-btn" style="padding:2px 7px; font-size:11px; cursor:pointer; flex:1;">अंतर देखें</button>' +
              '<button type="button" class="mw-ui-button drm-visual-preview-btn" style="padding:2px 7px; font-size:11px; cursor:pointer; background:#eaf3ff; border-color:#3366cc; color:#3366cc;">यथादृश्य</button>' +
              '<button type="button" class="mw-ui-button drm-remove-row-btn" style="padding:2px 7px; font-size:11px; cursor:pointer;">हटाएँ</button>' +
              '</div>' +
              '</div>';

        upsertTableRow(pageTitle, 'fix', detailsHtml, statusHtml, actionHtml, isSavedNow);
    }

    $j('#drm-results-tbody').on('change', '.drm-cluster-chk', function () {
        const $row = $j(this).closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored || !stored.origWikitext) return;

        const selectedIndices = [];
        $row.find('.drm-cluster-chk:checked').each(function () {
            const idxVal = parseInt($j(this).attr('data-cluster-index'), 10);
            if (!isNaN(idxVal)) selectedIndices.push(idxVal);
        });

        const updated = _runSafeFixAnalysis(
            stored.origWikitext,
            stored.matchRule,
            stored.minSimPct,
            stored.removeTpl,
            stored.removeTplIfClean,
            stored.useRp,
            selectedIndices
        );
        updated.revid = stored.revid;
        updated.timestamp = stored.timestamp;
        updated.origWikitext = stored.origWikitext;
        updated.matchRule = stored.matchRule;
        updated.minSimPct = stored.minSimPct;
        updated.removeTpl = stored.removeTpl;
        updated.removeTplIfClean = stored.removeTplIfClean;
        updated.useRp = stored.useRp;

        delete updated.cachedDiffHtml;
        delete updated.cachedVisualDiffHtml;
        removeDiffRowFor($row);
        $row.find('.drm-diff-preview-btn').text('अंतर देखें');

        state.setFixResult(title, updated);

        $row.find('td').eq(1).html(buildFixDetailsHtml(updated, false));
        $row.find('td').eq(2).html(
            updated.templateRemoved
                ? '<span style="color:#14866d; font-weight:bold;">साँचा हटाया गया</span>'
                : '<span style="color:#72777d;">लागू नहीं</span>'
        );
        $row.find('.drm-single-save-btn').prop('disabled', !updated.changed);
        updateControlsState();
    });

    $j('#drm-results-tbody').on('click', '.drm-remove-row-btn', function () {
        const $row = $j(this).closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        if (title) {
            state.removeResultEntry(title);
        }
        removeResultRowAndDiff($row);
        updateControlsState();
    });

    async function _renderRowDiffContent($diffRow, title, stored, mode) {
        const $scroll = $diffRow.find('.drm-diff-scroll');
        $diffRow.attr('data-diff-mode', mode);
        $diffRow.find('.drm-diff-tab-wt').removeClass('drm-diff-tab-active');
        $diffRow.find('.drm-diff-tab-vis').removeClass('drm-diff-tab-active');
        if (mode === 'visual') {
            $diffRow.find('.drm-diff-tab-vis').addClass('drm-diff-tab-active');
        } else {
            $diffRow.find('.drm-diff-tab-wt').addClass('drm-diff-tab-active');
        }

        if (mode === 'wikitext') {
            let diffBodyHtml = stored.cachedDiffHtml;
            if (diffBodyHtml === undefined) {
                $scroll.html('<div style="padding:10px; color:#54595d;">विकिटेक्स्ट अंतर लोड हो रहा है...</div>');
                diffBodyHtml = await client.compareWikitext(title, stored.newWikitext, stored.revid);
                stored.cachedDiffHtml = diffBodyHtml;
            }
            const diffTable = diffBodyHtml
                ? '<table class="diff diff-contentalign-left" data-mw="interface"><colgroup><col class="diff-marker" /><col class="diff-content" /><col class="diff-marker" /><col class="diff-content" /></colgroup><tbody>' + diffBodyHtml + '</tbody></table>'
                : '<div style="padding:10px; color:#54595d; text-align:center;">वर्तमान पृष्ठ से कोई अंतर नहीं मिला।</div>';
            $scroll.html(diffTable);
            return;
        }

        let visDiffHtml = stored.cachedVisualDiffHtml;
        if (visDiffHtml === undefined) {
            $scroll.html('<div style="padding:10px; color:#54595d;">यथादृश्य (Visual) अंतर एवं पूर्वावलोकन लोड हो रहा है...</div>');
            const pair = await client.parseVisualComparison(title, stored.origWikitext, stored.newWikitext, stored.revid);
            visDiffHtml = buildVisualDiffAndPreviewHtml(doc, pair.oldHtml, pair.newHtml, {
                templateRemoved: stored.templateRemoved,
                oldWikitext: stored.origWikitext,
                newWikitext: stored.newWikitext
            });
            stored.cachedVisualDiffHtml = visDiffHtml;
        }
        $scroll.html(visDiffHtml);
        if ($scroll[0]) {
            wireVisualSubtabs($scroll[0]);
        }
    }

    async function _handleRowPreviewTrigger($row, targetMode, isVisualBtn) {
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return;

        const $diffBtn = $row.find('.drm-diff-preview-btn');
        const $visBtn = $row.find('.drm-visual-preview-btn');
        const $existingDiff = $row.next('tr.drm-diff-row');

        if ($existingDiff.length) {
            const curMode = $existingDiff.attr('data-diff-mode') || 'wikitext';
            if ($existingDiff.is(':visible') && (!targetMode || curMode === targetMode)) {
                $existingDiff.hide();
                $diffBtn.text('अंतर देखें');
                return;
            }
            $existingDiff.show();
            $diffBtn.text('अंतर छिपाएँ');
            const nextMode = targetMode || curMode;
            if (nextMode !== curMode) {
                try {
                    await _renderRowDiffContent($existingDiff, title, stored, nextMode);
                } catch (err) {
                    notify('अंतर लोड करने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
                }
            }
            return;
        }

        const mode = targetMode || 'wikitext';
        $diffBtn.prop('disabled', true);
        $visBtn.prop('disabled', true);
        if (isVisualBtn) {
            $visBtn.text('लोड...');
        } else {
            $diffBtn.text('लोड हो रहा है...');
        }

        try {
            const summaryText = buildFixEditSummary(stored);
            const $diffRow = $j('<tr>')
                .addClass('drm-diff-row')
                .attr('data-diff-mode', mode)
                .append(
                    $j('<td colspan="4" class="drm-diff-cell">').html(
                        '<div class="drm-diff-header">' +
                        '<span><strong>पूर्वावलोकन:</strong> ' + esc(title) +
                        ' | <span style="color:#54595d;">सारांश: <code>' + esc(summaryText) + '</code></span>' +
                        '<span class="drm-diff-mode-tabs">' +
                        '<button type="button" class="mw-ui-button drm-diff-tab-btn drm-diff-tab-wt">विकिटेक्स्ट अंतर</button>' +
                        '<button type="button" class="mw-ui-button drm-diff-tab-btn drm-diff-tab-vis">यथादृश्य अंतर एवं पूर्वावलोकन</button>' +
                        '</span></span>' +
                        '<button type="button" class="mw-ui-button drm-close-diff-btn" style="padding:2px 8px; font-size:11px; cursor:pointer;">पूर्वावलोकन बंद करें</button>' +
                        '</div>' +
                        '<div class="drm-diff-scroll"></div>'
                    )
                );

            await _renderRowDiffContent($diffRow, title, stored, mode);
            $row.after($diffRow);
            $diffBtn.prop('disabled', false).text('अंतर छिपाएँ');
            $visBtn.prop('disabled', false).text('यथादृश्य');
        } catch (err) {
            removeDiffRowFor($row);
            $diffBtn.prop('disabled', false).text('अंतर देखें');
            $visBtn.prop('disabled', false).text('यथादृश्य');
            notify('अंतर लोड करने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
        }
    }

    $j('#drm-results-tbody').on('click', '.drm-diff-preview-btn', function () {
        _handleRowPreviewTrigger($j(this).closest('tr.drm-result-row'), null, false);
    });

    $j('#drm-results-tbody').on('click', '.drm-visual-preview-btn', function () {
        _handleRowPreviewTrigger($j(this).closest('tr.drm-result-row'), 'visual', true);
    });

    $j('#drm-results-tbody').on('click', '.drm-diff-tab-wt', async function () {
        const $diffRow = $j(this).closest('tr.drm-diff-row');
        const $row = $diffRow.prev('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return;
        try {
            await _renderRowDiffContent($diffRow, title, stored, 'wikitext');
        } catch (err) {
            notify('विकिटेक्स्ट अंतर लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-results-tbody').on('click', '.drm-diff-tab-vis', async function () {
        const $diffRow = $j(this).closest('tr.drm-diff-row');
        const $row = $diffRow.prev('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return;
        try {
            await _renderRowDiffContent($diffRow, title, stored, 'visual');
        } catch (err) {
            notify('यथादृश्य अंतर लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-results-tbody').on('click', '.drm-close-diff-btn', function () {
        const $diffRow = $j(this).closest('tr.drm-diff-row');
        const $parentRow = $diffRow.prev('tr.drm-result-row');
        $diffRow.hide();
        if ($parentRow.length) $parentRow.find('.drm-diff-preview-btn').text('अंतर देखें');
    });

    async function executeSingleFixSave($btn) {
        const $row = $btn.closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return false;

        $btn.prop('disabled', true).text('सहेजा जा रहा है...');
        try {
            await client.saveFixedWikitextToPage(title, stored);
            const diffUrl = getPageUrl(title, { diff: 'cur', oldid: 'prev' });
            $j('#drm-stat-saved').text((parseInt($j('#drm-stat-saved').text(), 10) || 0) + 1);
            moveTitleToBoxB(title, buildFixShortNote(stored), true, title);
            state.removeFixResultEntry(title);

            if ($j('#drm-auto-clear-done').is(':checked')) {
                removeResultRowAndDiff($row);
                logMsg('संशोधन सहेजा गया एवं तालिका से हटाया गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            } else {
                removeDiffRowFor($row);
                $row.attr('data-done', '1');
                $row.find('td').last().html(buildDoneCell(title, 'संशोधन सहेजा गया'));
                logMsg('संशोधन सहेजा गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            }
            updateControlsState();
            return true;
        } catch (err) {
            $btn.prop('disabled', false).text('संशोधन सहेजें');
            notify('सहेजने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
            return false;
        }
    }

    async function executeSingleScanTag($btn) {
        const $row = $btn.closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        const cachedHit = state.getCachedScanResult(title, state.currentMinSimPct, false);
        const stored = (cachedHit && cachedHit.entry) || state.scanResultsStore[title];
        if (!stored) return false;

        $btn.prop('disabled', true).text('जोड़ा जा रहा है...');
        try {
            await client.tagPageWithDuplicateTemplate(title, stored.duplicateInfo);
            stored.alreadyTagged = true;
            const diffUrl = getPageUrl(title, { diff: 'cur', oldid: 'prev' });
            $j('#drm-stat-saved').text((parseInt($j('#drm-stat-saved').text(), 10) || 0) + 1);
            moveTitleToBoxB(title, 'रखरखाव साँचा जोड़ा गया', true, title);

            if ($j('#drm-auto-clear-done').is(':checked')) {
                removeResultRowAndDiff($row);
                logMsg('साँचा जोड़ा गया एवं तालिका से हटाया गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            } else {
                $row.attr('data-done', '1');
                $row.find('td').eq(2).html('<span style="color:#14866d; font-weight:bold;">साँचा जोड़ा गया</span>');
                $row.find('td').last().html(buildDoneCell(title, 'साँचा जोड़ा गया'));
                logMsg('साँचा जोड़ा गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            }
            updateControlsState();
            return true;
        } catch (err) {
            $btn.prop('disabled', false).text('साँचा जोड़ें');
            notify('साँचा जोड़ने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
            return false;
        }
    }

    $j('#drm-results-tbody').on('click', '.drm-single-save-btn', function () {
        executeSingleFixSave($j(this));
    });

    $j('#drm-results-tbody').on('click', '.drm-single-tag-btn', function () {
        executeSingleScanTag($j(this));
    });

    $j('#drm-save-all-btn').on('click', async function () {
        const $btns = $j('#drm-results-tbody .drm-single-save-btn:not(:disabled)');
        if (!$btns.length) return;
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        state.isStopRequested = false;
        setBusyState(true);
        for (let i = 0; i < $btns.length; i++) {
            if (state.isStopRequested) break;
            const $cur = $j($btns[i]);
            if ($cur.closest('tr.drm-result-row').length) {
                await executeSingleFixSave($cur);
                if (i < $btns.length - 1 && !state.isStopRequested) {
                    await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                }
            }
        }
        setBusyState(false);
    });

    $j('#drm-tag-all-btn').on('click', async function () {
        const $btns = $j('#drm-results-tbody .drm-single-tag-btn:not(:disabled)');
        if (!$btns.length) return;
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        state.isStopRequested = false;
        setBusyState(true);
        for (let i = 0; i < $btns.length; i++) {
            if (state.isStopRequested) break;
            const $cur = $j($btns[i]);
            if ($cur.closest('tr.drm-result-row').length) {
                await executeSingleScanTag($cur);
                if (i < $btns.length - 1 && !state.isStopRequested) {
                    await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                }
            }
        }
        setBusyState(false);
    });

    function updateProgressUI(total, done, found, saved, clean) {
        const pct = total > 0 ? Math.round((done / total) * 100) : 0;
        $j('#drm-stats').show();
        $j('#drm-stat-total').text(total);
        $j('#drm-stat-done').text(done);
        $j('#drm-stat-found').text(found);
        $j('#drm-stat-saved').text(saved);
        $j('#drm-stat-clean').text(clean);
        $j('#drm-stat-percent').text(pct + '%');
        $j('#drm-stat-bar').css('width', pct + '%');
    }

    function _extractCategoriesFromParse(parseObj) {
        const rawCats = (parseObj && parseObj.categories) || [];
        return rawCats.map(function (c) {
            const catName = typeof c === 'string' ? c : (c.category || c['*'] || '');
            return catName.replace(/_/g, ' ').trim();
        }).filter(Boolean);
    }

    function _extractHtmlFromParse(parseObj) {
        if (!parseObj) return '';
        if (typeof parseObj.text === 'string') return parseObj.text;
        if (parseObj.text && typeof parseObj.text['*'] === 'string') return parseObj.text['*'];
        return '';
    }

    // मोड 1A: द्वि-स्तरीय सटीक निस्यंदन (Batch + 6x Parallel DOM Filter)
    $j('#drm-prefilter-btn').on('click', async function () {
        const rawList = parseBoxALines($j('#drm-input-a').val() || '');
        if (!rawList.length) {
            notify('निस्यंदन हेतु बॉक्स 2A में पृष्ठ उपलब्ध नहीं हैं।', { type: 'warn' });
            return;
        }

        const filterType = $j('#drm-filter-type').val();
        const skipTagged = $j('#drm-skip-tagged').is(':checked');
        const parsedMinSim = parseInt($j('#drm-min-sim').val(), 10);
        const minSimPct = isNaN(parsedMinSim) ? 0 : parsedMinSim;
        state.setMinSimPct(minSimPct);

        state.isStopRequested = false;
        setBusyState(true);
        $j('#drm-log').empty();

        const total = rawList.length;
        let done = 0;
        let found = 0;
        let clean = 0;
        updateProgressUI(total, 0, 0, 0, 0);

        const domParser = createDomParser();
        const stage2Candidates = [];
        const confirmedTitles = [];
        const failedStage1Titles = [];
        let stage1ProcessedIdx = 0;

        logMsg('<strong>चरण 1/2 (बैच विकिटेक्स्ट परीक्षण): ' + total + ' पृष्ठों का प्रारंभिक निस्यंदन प्रारंभ...</strong>', '#3366cc');

        for (let b = 0; b < rawList.length; b += 25) {
            if (state.isStopRequested) break;
            const batch = rawList.slice(b, b + 25);

            try {
                const qData = await client.fetchPagesWikitextAndCats(batch, { includeCategories: true });
                if (state.isStopRequested) break;
                const pages = (qData && qData.query && qData.query.pages) ? qData.query.pages : [];

                for (let p = 0; p < pages.length; p++) {
                    const pg = pages[p];
                    const pTitle = pg.title;
                    state.globalSeenPages.add(pTitle);

                    if (pg.missing) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'पृष्ठ अनुपस्थित', false);
                        continue;
                    }

                    const cats = (pg.categories || []).map(function (c) {
                        return (c.title || '').replace(/^श्रेणी:/, '').trim();
                    });
                    const content = (pg.revisions && pg.revisions[0] && pg.revisions[0].slots && pg.revisions[0].slots.main)
                        ? pg.revisions[0].slots.main.content
                        : null;

                    if (content === null) {
                        stage2Candidates.push(pTitle);
                        continue;
                    }

                    const isAlreadyTagged = cats.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                        cats.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                        hasDuplicateTemplate(content);
                    const isGAFA = cats.indexOf('निर्वाचित लेख') !== -1 || cats.indexOf('अच्छे लेख') !== -1;

                    if (skipTagged && isAlreadyTagged) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'पूर्व से साँचा उपस्थित', false);
                        continue;
                    }
                    if (skipTagged && isGAFA) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'निर्वाचित/अच्छा लेख', false);
                        continue;
                    }

                    const uniqueRefs = extractUniqueRefBlocksFromWikitext(content);
                    const hasRefTemplates = /\{\{\s*(?:refn|r|sfn|harv|cite Q)\b/i.test(content);

                    if (uniqueRefs.length < 2 && !hasRefTemplates) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'केवल ' + uniqueRefs.length + ' सन्दर्भ', false);
                        continue;
                    }

                    const targetFreq = Object.create(null);
                    let hasRepeatedTarget = false;
                    for (let rIdx = 0; rIdx < uniqueRefs.length; rIdx++) {
                        const target = extractPrimaryTargetFromWikitext(uniqueRefs[rIdx]);
                        if (target && target.key) {
                            const freqKey = target.key + '::' + extractDifferentiatingParams(uniqueRefs[rIdx]);
                            targetFreq[freqKey] = (targetFreq[freqKey] || 0) + 1;
                            if (targetFreq[freqKey] >= 2) {
                                hasRepeatedTarget = true;
                                break;
                            }
                        }
                    }

                    const hasIdParams = /\|\s*(?:doi|pmid|pmc|jstor|bibcode|arxiv|isbn)\s*=\s*[^|}\s]+/i.test(content);

                    if (filterType === 'wikitext_fast') {
                        done++;
                        if (hasRepeatedTarget) {
                            found++;
                            confirmedTitles.push(pTitle);
                        } else {
                            clean++;
                            moveTitleToBoxB(pTitle, 'द्विरुक्त सन्दर्भ नहीं', false);
                        }
                    } else {
                        if (hasRepeatedTarget || hasIdParams || hasRefTemplates) {
                            stage2Candidates.push(pTitle);
                        } else {
                            done++;
                            clean++;
                            moveTitleToBoxB(pTitle, 'कोई द्विरुक्त सन्दर्भ नहीं', false);
                        }
                    }
                }
                stage1ProcessedIdx = Math.min(b + batch.length, rawList.length);
                updateProgressUI(total, done, found, 0, clean);
            } catch (batchErr) {
                if (state.isStopRequested) break;
                logMsg('बैच त्रुटि: ' + esc(formatMwApiError(batchErr)), '#ac6600');
                if (filterType === 'wikitext_fast') {
                    for (let fb = 0; fb < batch.length; fb++) {
                        failedStage1Titles.push(batch[fb]);
                    }
                } else {
                    for (let fb = 0; fb < batch.length; fb++) {
                        stage2Candidates.push(batch[fb]);
                    }
                }
                stage1ProcessedIdx = Math.min(b + batch.length, rawList.length);
            }
        }

        const completedStage2Set = new Set();

        if (filterType === 'exact_parallel' && stage2Candidates.length > 0 && !state.isStopRequested) {
            logMsg('<strong>चरण 2/2 (6x समानांतर परीक्षण): ' + stage2Candidates.length + ' संभावित पृष्ठों का विस्तृत मिलान...</strong>', '#3366cc');
            let cursor = 0;
            const CONCURRENCY = 6;

            async function runWorker() {
                while (cursor < stage2Candidates.length && !state.isStopRequested) {
                    const candTitle = stage2Candidates[cursor++];
                    try {
                        const parseData = await client.parsePageHtmlAndCats(candTitle);
                        if (state.isStopRequested) break;
                        completedStage2Set.add(candTitle);

                        if (!parseData || !parseData.parse) {
                            done++;
                            clean++;
                            moveTitleToBoxB(candTitle, 'पृष्ठ अनुपस्थित', false);
                            updateProgressUI(total, done, found, 0, clean);
                            continue;
                        }

                        const realTitle = parseData.parse.title || candTitle;
                        state.globalSeenPages.add(realTitle);
                        const cats = _extractCategoriesFromParse(parseData.parse);
                        const alreadyTagged = cats.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                            cats.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1;
                        const isGAFA = cats.indexOf('निर्वाचित लेख') !== -1 || cats.indexOf('अच्छे लेख') !== -1;

                        if (skipTagged && (alreadyTagged || isGAFA)) {
                            done++;
                            clean++;
                            moveTitleToBoxB(realTitle, 'पूर्व से टैग / निर्वाचित', false);
                            updateProgressUI(total, done, found, 0, clean);
                            continue;
                        }

                        const parsedDoc = domParser.parseFromString(_extractHtmlFromParse(parseData.parse), 'text/html');
                        const dups = extractDuplicatesFromDOM(parsedDoc, minSimPct);

                        if (dups.length > 0) {
                            done++;
                            found++;
                            confirmedTitles.push(realTitle);
                            state.setScanResult(realTitle, {
                                duplicateInfo: dups,
                                alreadyTagged: alreadyTagged,
                                isGAFA: isGAFA
                            }, minSimPct);
                            addScanResultRow(realTitle, dups, { alreadyTagged: alreadyTagged, isGAFA: isGAFA });
                            logMsg('चिह्नित: <b>' + esc(realTitle) + '</b> (' + dups.length + ' द्विरुक्त सन्दर्भ)', '#d33');
                        } else {
                            done++;
                            clean++;
                            moveTitleToBoxB(realTitle, 'स्वच्छ पृष्ठ', false);
                        }
                        updateProgressUI(total, done, found, 0, clean);
                    } catch (pErr) {
                        if (state.isStopRequested) break;
                        completedStage2Set.add(candTitle);
                        done++;
                        confirmedTitles.push(candTitle);
                        logMsg('त्रुटि (' + esc(candTitle) + '): ' + esc(formatMwApiError(pErr)), '#ac6600');
                        updateProgressUI(total, done, found, 0, clean);
                    }
                }
            }

            const workers = [];
            for (let w = 0; w < CONCURRENCY; w++) {
                workers.push(runWorker());
            }
            await Promise.all(workers);
        }

        const untestedStage1Titles = rawList.slice(stage1ProcessedIdx);
        const untestedStage2Titles = stage2Candidates.filter(function (t) {
            return !completedStage2Set.has(t);
        });
        const remainingBoxA = state.buildPrefilterRemainingBoxA(
            confirmedTitles,
            untestedStage2Titles.concat(failedStage1Titles),
            untestedStage1Titles
        );

        $j('#drm-input-a').val(remainingBoxA.join('\n'));
        updateCounts();

        if (state.isStopRequested) {
            logMsg('<strong>निस्यंदन रोका गया: ' + remainingBoxA.length + ' पृष्ठ (अपरीक्षित पृष्ठों सहित) बॉक्स 2A में सुरक्षित रखे गए।</strong>', '#ac6600');
        } else {
            logMsg('<strong>निस्यंदन पूर्ण: ' + remainingBoxA.length + ' पृष्ठ बॉक्स 2A में सुरक्षित तथा ' + clean + ' स्वच्छ लेख बॉक्स 2B में पृथक किए गए।</strong>', '#14866d');
        }
        setBusyState(false);
    });

    // मोड 1B: परीक्षण एवं साँचा टैगिंग प्रक्रिया
    $j('#drm-scan-start-btn').on('click', async function () {
        const rawList = parseBoxALines($j('#drm-input-a').val() || '');
        if (!rawList.length) {
            notify('कृपया बॉक्स 2A में कम से कम एक पृष्ठ का नाम दर्ज करें।', { type: 'warn' });
            return;
        }

        const opMode = $j('#drm-scan-op-mode').val();
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        const parsedMinSim = parseInt($j('#drm-min-sim').val(), 10);
        const minSimPct = isNaN(parsedMinSim) ? 0 : parsedMinSim;
        state.setMinSimPct(minSimPct);
        const skipTagged = $j('#drm-skip-tagged').is(':checked');
        const keepOnlyDups = $j('#drm-keep-only-dups').is(':checked');

        state.isStopRequested = false;
        setBusyState(true);
        $j('#drm-log').empty();

        const total = rawList.length;
        let done = 0;
        let found = 0;
        let tagged = 0;
        let clean = 0;
        updateProgressUI(total, 0, 0, 0, 0);

        const domParser = createDomParser();

        logMsg('<strong>' + total + ' पृष्ठों पर परीक्षण / टैगिंग प्रारंभ (न्यूनतम समानता: ' + minSimPct + '%)...</strong>', '#3366cc');

        for (let i = 0; i < rawList.length; i++) {
            if (state.isStopRequested) {
                logMsg('<strong>प्रक्रिया उपयोगकर्ता द्वारा रोक दी गई।</strong>', '#d33');
                break;
            }

            const title = rawList[i];
            state.globalSeenPages.add(title);

            const cachedHit = state.getCachedScanResult(title, minSimPct, skipTagged);
            if (cachedHit) {
                const canonicalTitle = state.normalizeTitleKey(title) || title;
                if (cachedHit.shouldSkip) {
                    done++;
                    clean++;
                    moveTitleToBoxB(canonicalTitle, 'पूर्व से टैग / निर्वाचित', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }
                const cached = cachedHit.entry;
                if (cached.duplicateInfo && cached.duplicateInfo.length > 0) {
                    found++;
                    if (opMode === 'autotag' && !cached.alreadyTagged && !cached.isGAFA) {
                        try {
                            await client.tagPageWithDuplicateTemplate(canonicalTitle, cached.duplicateInfo);
                            cached.alreadyTagged = true;
                            tagged++;
                            addScanResultRow(canonicalTitle, cached.duplicateInfo, { taggedNow: true });
                            moveTitleToBoxB(canonicalTitle, 'साँचा जोड़ा गया', true, title);
                            logMsg('साँचा जोड़ा गया: <b>' + esc(canonicalTitle) + '</b>', '#14866d');
                            if (i < rawList.length - 1 && !state.isStopRequested) {
                                await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                            }
                        } catch (tagErr) {
                            logMsg('त्रुटि (' + esc(canonicalTitle) + '): ' + esc(formatMwApiError(tagErr)), '#d33');
                            addScanResultRow(canonicalTitle, cached.duplicateInfo, { alreadyTagged: cached.alreadyTagged, isGAFA: cached.isGAFA });
                        }
                    } else {
                        addScanResultRow(canonicalTitle, cached.duplicateInfo, { alreadyTagged: cached.alreadyTagged, isGAFA: cached.isGAFA });
                    }
                    done++;
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }
            }

            logMsg('[' + (i + 1) + '/' + total + '] <b>' + esc(title) + '</b> का परीक्षण किया जा रहा है...');
            try {
                const parseData = await client.parsePageHtmlAndCats(title);

                if (!parseData || !parseData.parse) {
                    done++;
                    clean++;
                    moveTitleToBoxB(title, 'पृष्ठ अनुपस्थित', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }

                const realTitle = parseData.parse.title || title;
                const cats = _extractCategoriesFromParse(parseData.parse);
                const alreadyTagged = cats.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                    cats.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1;
                const isGAFA = cats.indexOf('निर्वाचित लेख') !== -1 || cats.indexOf('अच्छे लेख') !== -1;

                if (skipTagged && (alreadyTagged || isGAFA)) {
                    done++;
                    clean++;
                    moveTitleToBoxB(realTitle, 'पूर्व से टैग / निर्वाचित', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }

                const parsedDoc = domParser.parseFromString(_extractHtmlFromParse(parseData.parse), 'text/html');
                const dups = extractDuplicatesFromDOM(parsedDoc, minSimPct);

                if (!dups.length) {
                    done++;
                    clean++;
                    moveTitleToBoxB(realTitle, 'स्वच्छ पृष्ठ', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }

                found++;
                state.setScanResult(realTitle, {
                    duplicateInfo: dups,
                    alreadyTagged: alreadyTagged,
                    isGAFA: isGAFA
                }, minSimPct);
                logMsg('चिह्नित: <b>' + esc(realTitle) + '</b> (' + dups.length + ' द्विरुक्त सन्दर्भ)', '#d33');

                if (opMode === 'autotag' && !alreadyTagged && !isGAFA) {
                    try {
                        await client.tagPageWithDuplicateTemplate(realTitle, dups);
                        state.markScanResultTagged(realTitle);
                        tagged++;
                        addScanResultRow(realTitle, dups, { taggedNow: true });
                        moveTitleToBoxB(realTitle, 'साँचा जोड़ा गया', true, title);
                        logMsg('साँचा जोड़ा गया: <b>' + esc(realTitle) + '</b>', '#14866d');
                        if (i < rawList.length - 1 && !state.isStopRequested) {
                            await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                        }
                    } catch (tErr) {
                        logMsg('त्रुटि (' + esc(realTitle) + '): ' + esc(formatMwApiError(tErr)), '#d33');
                        addScanResultRow(realTitle, dups, { alreadyTagged: alreadyTagged, isGAFA: isGAFA });
                    }
                } else {
                    addScanResultRow(realTitle, dups, { alreadyTagged: alreadyTagged, isGAFA: isGAFA });
                }
                done++;
                updateProgressUI(total, done, found, tagged, clean);
            } catch (err) {
                logMsg('त्रुटि (' + esc(title) + '): ' + esc(formatMwApiError(err)), '#ac6600');
                done++;
                updateProgressUI(total, done, found, tagged, clean);
            }
        }

        logMsg('<strong>परीक्षण प्रक्रिया पूर्ण हुई। कुल ' + found + ' पृष्ठों में द्विरुक्त सन्दर्भ मिले।</strong>', '#3366cc');
        setBusyState(false);
    });

    // मोड 2: सन्दर्भ एकीकरण एवं निस्तारण प्रक्रिया
    $j('#drm-fix-start-btn').on('click', async function () {
        const rawList = parseBoxALines($j('#drm-input-a').val() || '');
        if (!rawList.length) {
            notify('कृपया बॉक्स 2A में कम से कम एक पृष्ठ का नाम दर्ज करें।', { type: 'warn' });
            return;
        }

        const opMode = $j('#drm-fix-op-mode').val();
        const matchRule = $j('#drm-match-rule').val();
        let minSimPct = parseInt($j('#drm-min-sim').val(), 10);
        if (isNaN(minSimPct)) minSimPct = 0;
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        const removeTpl = $j('#drm-remove-tpl').is(':checked');
        const removeTplIfClean = $j('#drm-remove-tpl-if-clean').is(':checked');
        const useRp = $j('#drm-use-rp').is(':checked');

        state.isStopRequested = false;
        setBusyState(true);
        $j('#drm-log').empty();

        const total = rawList.length;
        let done = 0;
        let fixable = 0;
        let saved = 0;
        let skipped = 0;
        updateProgressUI(total, 0, 0, 0, 0);

        logMsg('<strong>' + total + ' पृष्ठों पर सन्दर्भ एकीकरण प्रारंभ (न्यूनतम समानता: ' + minSimPct + '%)...</strong>', '#3366cc');

        for (let i = 0; i < rawList.length; i++) {
            if (state.isStopRequested) {
                logMsg('<strong>प्रक्रिया उपयोगकर्ता द्वारा रोक दी गई।</strong>', '#d33');
                break;
            }

            const title = rawList[i];
            logMsg('[' + (i + 1) + '/' + total + '] <b>' + esc(title) + '</b> का विश्लेषण किया जा रहा है...');

            try {
                const qData = await client.fetchPagesWikitextAndCats(title, {
                    includeCategories: false,
                    rvprop: 'content|ids|timestamp'
                });

                const page = (qData && qData.query && qData.query.pages) ? qData.query.pages[0] : null;
                if (!page || page.missing || !page.revisions || !page.revisions[0]) {
                    done++;
                    skipped++;
                    moveTitleToBoxB(title, 'पृष्ठ अनुपस्थित', true, title);
                    updateProgressUI(total, done, fixable, saved, skipped);
                    continue;
                }

                const realTitle = page.title || title;
                const rev = page.revisions[0];
                const wikitext = (rev.slots && rev.slots.main) ? rev.slots.main.content : '';

                const analysis = _runSafeFixAnalysis(wikitext, matchRule, minSimPct, removeTpl, removeTplIfClean, useRp);
                analysis.revid = rev.revid;
                analysis.timestamp = rev.timestamp;
                analysis.origWikitext = wikitext;
                analysis.matchRule = matchRule;
                analysis.minSimPct = minSimPct;
                analysis.removeTpl = removeTpl;
                analysis.removeTplIfClean = removeTplIfClean;
                analysis.useRp = useRp;

                const wpNote = analysis.skippedWikipediaRefs > 0
                    ? ' (wikipedia.org के ' + analysis.skippedWikipediaRefs + ' सन्दर्भ बाहर रखे गए)'
                    : '';

                if (!analysis.changed || (analysis.mergedCount === 0 && analysis.collapsedRepeatCount === 0 && analysis.cleanedCiteEchoCount === 0 && !analysis.templateRemoved)) {
                    logMsg('अपरिवर्तित (' + esc(realTitle) + '): कोई एकीकरण योग्य द्विरुक्त सन्दर्भ नहीं मिला।' + wpNote, '#54595d');
                    done++;
                    skipped++;
                    moveTitleToBoxB(realTitle, 'कोई बदलाव अपेक्षित नहीं', true, title);
                    updateProgressUI(total, done, fixable, saved, skipped);
                    continue;
                }

                fixable++;
                const shortNote = buildFixShortNote(analysis);

                if (opMode === 'autosave') {
                    await client.saveFixedWikitextToPage(realTitle, analysis);
                    saved++;
                    addFixResultRow(realTitle, analysis, true);
                    moveTitleToBoxB(realTitle, shortNote, true, title);
                    const diffUrl = getPageUrl(realTitle, { diff: 'cur', oldid: 'prev' });
                    logMsg('सफलतापूर्वक सहेजा गया (' + esc(realTitle) + '): ' + esc(shortNote) + '।' + wpNote + ' <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');

                    if (i < rawList.length - 1 && !state.isStopRequested) {
                        await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                    }
                } else {
                    state.setFixResult(realTitle, analysis);
                    addFixResultRow(realTitle, analysis, false);
                    logMsg('समीक्षा हेतु तैयार (' + esc(realTitle) + '): ' + esc(shortNote) + '।' + wpNote, '#3366cc');
                }

                done++;
                updateProgressUI(total, done, fixable, saved, skipped);
            } catch (err) {
                logMsg('त्रुटि (' + esc(title) + '): ' + esc(formatMwApiError(err)), '#d33');
                done++;
                skipped++;
                updateProgressUI(total, done, fixable, saved, skipped);
            }
        }

        logMsg('<strong>एकीकरण प्रक्रिया पूर्ण हुई। कुल ' + fixable + ' पृष्ठ संशोधन योग्य/सहेजे गए।</strong>', '#3366cc');
        setBusyState(false);
    });
}

// @bundle-ignore-start
module.exports = {
    initUnifiedDupRefUI
};
// @bundle-ignore-end
