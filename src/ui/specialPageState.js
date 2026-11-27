'use strict';

function _normalizeStoreTitleKey(title) {
    return String(title || '').replace(/_/g, ' ').trim();
}

function _dedupeTitleArray(list) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
        const t = String(list[i] || '').trim();
        if (t && !seen.has(t)) {
            seen.add(t);
            out.push(t);
        }
    }
    return out;
}

function createSpecialPageState() {
    const state = {
        activeMode: 'scan',
        isBusy: false,
        isStopRequested: false,
        currentMinSimPct: 0,
        globalSeenPages: new Set(),
        scanResultsStore: {},
        fixResultsStore: {},
        loaderPagination: {
            queryKey: '',
            continueData: null,
            hasMore: false,
            batchCount: 0,
            totalLoaded: 0
        },
        myContribsPagination: {
            ns: '',
            continueData: null,
            hasMore: true,
            batchCount: 0
        },

        normalizeTitleKey: _normalizeStoreTitleKey,

        setActiveMode: function (mode) {
            if (mode === 'fix') {
                state.activeMode = 'fix';
            } else if (mode === 'sandbox') {
                state.activeMode = 'sandbox';
            } else {
                state.activeMode = 'scan';
            }
            return state.activeMode;
        },

        setMinSimPct: function (newMinSimPct) {
            const parsed = parseInt(newMinSimPct, 10);
            const normalized = isNaN(parsed) ? 0 : parsed;
            if (normalized !== state.currentMinSimPct) {
                state.currentMinSimPct = normalized;
                state.scanResultsStore = {};
                state.fixResultsStore = {};
                return true;
            }
            return false;
        },

        setScanResult: function (title, data, minSimPct) {
            const key = _normalizeStoreTitleKey(title);
            if (!key) return;
            const sim = (typeof minSimPct === 'number' && !isNaN(minSimPct)) ? minSimPct : state.currentMinSimPct;
            state.scanResultsStore[key] = {
                duplicateInfo: data.duplicateInfo || [],
                alreadyTagged: Boolean(data.alreadyTagged),
                isGAFA: Boolean(data.isGAFA),
                minSimPct: sim
            };
        },

        markScanResultTagged: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (key && state.scanResultsStore[key]) {
                state.scanResultsStore[key].alreadyTagged = true;
            }
        },

        getCachedScanResult: function (title, minSimPct, skipTagged) {
            const key = _normalizeStoreTitleKey(title);
            const entry = key ? state.scanResultsStore[key] : null;
            if (!entry) return null;
            const sim = (typeof minSimPct === 'number' && !isNaN(minSimPct)) ? minSimPct : state.currentMinSimPct;
            if (entry.minSimPct !== sim) {
                return null;
            }
            if (skipTagged && (entry.alreadyTagged || entry.isGAFA)) {
                return {
                    shouldSkip: true,
                    entry: entry
                };
            }
            return {
                shouldSkip: false,
                entry: entry
            };
        },

        setFixResult: function (title, analysis) {
            const key = _normalizeStoreTitleKey(title);
            if (!key) return;
            state.fixResultsStore[key] = analysis;
        },

        getFixResult: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (!key) return undefined;
            return state.fixResultsStore[key] || state.fixResultsStore[title];
        },

        removeFixResultEntry: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (key) delete state.fixResultsStore[key];
            if (title) delete state.fixResultsStore[title];
        },

        removeResultEntry: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (key) {
                delete state.scanResultsStore[key];
                delete state.fixResultsStore[key];
            }
            if (title && title !== key) {
                delete state.scanResultsStore[title];
                delete state.fixResultsStore[title];
            }
        },

        removeDoneResultEntries: function (titles) {
            if (!Array.isArray(titles)) return;
            for (let i = 0; i < titles.length; i++) {
                state.removeResultEntry(titles[i]);
            }
        },

        clearAllResults: function () {
            state.scanResultsStore = {};
            state.fixResultsStore = {};
        },

        resetLoaderPagination: function () {
            state.loaderPagination.queryKey = '';
            state.loaderPagination.continueData = null;
            state.loaderPagination.hasMore = false;
            state.loaderPagination.batchCount = 0;
            state.loaderPagination.totalLoaded = 0;
        },

        resetMyContribsPagination: function () {
            state.myContribsPagination.ns = '';
            state.myContribsPagination.continueData = null;
            state.myContribsPagination.hasMore = true;
            state.myContribsPagination.batchCount = 0;
        },

        resetAllPagination: function () {
            state.resetLoaderPagination();
            state.resetMyContribsPagination();
            state.globalSeenPages.clear();
        },

        buildPrefilterRemainingBoxA: function (confirmedTitles, untestedStage2Candidates, untestedStage1Titles) {
            const combined = []
                .concat(Array.isArray(confirmedTitles) ? confirmedTitles : [])
                .concat(Array.isArray(untestedStage2Candidates) ? untestedStage2Candidates : [])
                .concat(Array.isArray(untestedStage1Titles) ? untestedStage1Titles : []);
            return _dedupeTitleArray(combined);
        }
    };

    return state;
}

// @bundle-ignore-start
module.exports = {
    createSpecialPageState
};
// @bundle-ignore-end
