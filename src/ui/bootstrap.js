'use strict';

// @bundle-ignore-start
const { initOnPageDuplicateChecker } = require('../dom/onPageChecker');
const { initUnifiedDupRefUI } = require('./specialPageUI');
// @bundle-ignore-end

function bootstrapDupRefFixer(windowObj, documentObj, mwObj, $) {
    const win = windowObj || (typeof window !== 'undefined' ? window : null);
    const doc = documentObj || (win && win.document) || (typeof document !== 'undefined' ? document : null);
    const mwEnv = mwObj || (win && win.mw) || (typeof mw !== 'undefined' ? mw : null);
    const jq = $ || (win && win.jQuery) || (typeof jQuery !== 'undefined' ? jQuery : null);

    if (!win || !doc || !mwEnv || !jq || !mwEnv.loader || typeof mwEnv.loader.using !== 'function') {
        return;
    }

    mwEnv.loader.using(['mediawiki.util', 'mediawiki.api'], function () {
        jq(function () {
            const specialPageUrl = mwEnv.util.getUrl('Special:BlankPage/DupRef');

            mwEnv.util.addPortletLink(
                'p-tb',
                specialPageUrl,
                'द्विरुक्त सन्दर्भ प्रबन्धक',
                't-dupref-manager',
                'द्विरुक्त सन्दर्भों का परीक्षण, टैगिंग एवं एकीकरण करें'
            );

            if (doc.getElementById('p-navigation')) {
                mwEnv.util.addPortletLink(
                    'p-navigation',
                    specialPageUrl,
                    'द्विरुक्त सन्दर्भ प्रबन्धक',
                    'n-dupref-manager',
                    'द्विरुक्त सन्दर्भ प्रबन्धक विशेष पृष्ठ खोलें'
                );
            }

            const nsNumber = mwEnv.config.get('wgNamespaceNumber');
            const actionName = mwEnv.config.get('wgAction');
            const wgPageName = mwEnv.config.get('wgPageName') || '';

            if (nsNumber === 0 && actionName === 'view') {
                const currentCleanTitle = wgPageName.replace(/_/g, ' ');
                const directFixUrl = mwEnv.util.getUrl('Special:BlankPage/DupRef', {
                    targetpage: currentCleanTitle,
                    mode: 'fix'
                });

                mwEnv.util.addPortletLink(
                    'p-tb',
                    directFixUrl,
                    'इस पृष्ठ के सन्दर्भ एकीकृत करें',
                    't-dupref-fix-current',
                    'वर्तमान लेख को द्विरुक्त सन्दर्भ प्रबन्धक (एकीकरण मोड) में खोलें'
                );

                if (doc.getElementById('p-cactions')) {
                    mwEnv.util.addPortletLink(
                        'p-cactions',
                        directFixUrl,
                        'सन्दर्भ एकीकृत करें',
                        'ca-dupref-fix-current',
                        'वर्तमान लेख के द्विरुक्त सन्दर्भ एकीकृत करें'
                    );
                }
            }

            const canonicalSpecial = mwEnv.config.get('wgCanonicalSpecialPageName') || '';
            const wgTitle = mwEnv.config.get('wgTitle') || '';
            const rawHref = (win.location && win.location.href) ? win.location.href : '';
            let decodedUrl = rawHref;
            try {
                decodedUrl = decodeURIComponent(rawHref);
            } catch (e) {
                decodedUrl = rawHref;
            }

            const isBlankPage = (
                canonicalSpecial === 'Blankpage' ||
                wgPageName.indexOf('BlankPage') !== -1 ||
                wgPageName.indexOf('खाली_पृष्ठ') !== -1
            );

            const hasDupRefSlug = (
                /\/DupRef(?:$|[?#&])/.test(decodedUrl) ||
                wgTitle === 'BlankPage/DupRef' ||
                wgTitle === 'खाली पृष्ठ/DupRef' ||
                /\/DupRef$/.test(wgPageName)
            );

            const hasResolverSlug = (
                decodedUrl.indexOf('RefResolver') !== -1 ||
                wgPageName.indexOf('RefResolver') !== -1 ||
                wgTitle.indexOf('RefResolver') !== -1
            );

            if (isBlankPage && (hasDupRefSlug || hasResolverSlug)) {
                const urlMode = mwEnv.util.getParamValue('mode');
                const targetPageParam = mwEnv.util.getParamValue('targetpage');
                const initialMode = (
                    urlMode === 'fix' ||
                    hasResolverSlug ||
                    (targetPageParam && urlMode !== 'scan')
                ) ? 'fix' : 'scan';
                initUnifiedDupRefUI(initialMode, {
                    window: win,
                    document: doc,
                    mw: mwEnv,
                    jQuery: jq
                });
                return;
            }

            if (
                actionName === 'view' &&
                !mwEnv.config.get('wgDiffNewId') &&
                !mwEnv.config.get('wgDiffOldId') &&
                (nsNumber === 0 || nsNumber === 2 || wgPageName.indexOf('सदस्य:') === 0)
            ) {
                initOnPageDuplicateChecker(doc, mwEnv);
            }
        });
    });
}

if (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof mw !== 'undefined' &&
    typeof jQuery !== 'undefined' &&
    !window.__DRM_SKIP_AUTO_INIT__
) {
    bootstrapDupRefFixer(window, document, mw, jQuery);
}

// @bundle-ignore-start
module.exports = {
    bootstrapDupRefFixer
};
// @bundle-ignore-end
