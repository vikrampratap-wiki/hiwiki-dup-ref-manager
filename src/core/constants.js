'use strict';

const DRM_VERSION = '6.0.0';
const DRM_USER_AGENT = 'DupRefManager/6.0 (Hindi Wikipedia)';

const OPEN_TPL = '{' + '{';
const CLOSE_TPL = '}' + '}';
const OPEN_LINK = '[' + '[';
const CLOSE_LINK = ']' + ']';
const TOOL_SUMMARY_TAG = ' (' + OPEN_LINK + 'सदस्य:विक्रम प्रताप/DupRefFixer.js|द्विरुक्त सन्दर्भ प्रबन्धक' + CLOSE_LINK + ')';

const HINDI_MONTHS = [
    'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून',
    'जुलाई', 'अगस्त', 'सितम्बर', 'अक्टूबर', 'नवम्बर', 'दिसम्बर'
];

const REF_HEADINGS_LIST = [
    'सन्दर्भ', 'टिप्पणियाँ', 'सन्दर्भ सूची', 'References',
    'टिप्पणी सूची', 'संदर्भ सूची', 'संदर्भ', 'टिप्पणी'
];

const TARGET_CHECK_CATEGORIES = [
    'श्रेणी:डुप्लिकेट सन्दर्भों वाले सभी लेख',
    'श्रेणी:डुप्लीकेट सन्दर्भों वाले सभी लेख',
    'श्रेणी:निर्वाचित लेख',
    'श्रेणी:अच्छे लेख'
];

const MAINTENANCE_TEMPLATE_ALIASES = [
    'duplicated citations',
    'duplicate references',
    'duplicate citations',
    'dupiref',
    'डुप्लिकेट सन्दर्भ',
    'डुप्लीकेट सन्दर्भ',
    'द्विरुक्त सन्दर्भ'
];

const SHORTHAND_BACKREFS = [
    'ibid',
    'opcit',
    'loccit',
    'idem',
    'वही',
    'तदेव',
    'पूर्वोक्त',
    'उपर्युक्त'
];

const VIDEO_HOSTS = [
    'youtube.com',
    'youtu.be',
    'vimeo.com'
];

const IGNORED_ARCHIVE_HOSTS = [
    'archive.org',
    'archive.today',
    'archive.is',
    'archive.ph',
    'archive.vn',
    'archive.md',
    'ghostarchive.org',
    'webcitation.org'
];

const IDENTIFIER_TYPES = [
    'doi',
    'pmid',
    'pmc',
    'jstor',
    'bibcode',
    'arxiv',
    'isbn'
];

// @bundle-ignore-start
module.exports = {
    DRM_VERSION,
    DRM_USER_AGENT,
    OPEN_TPL,
    CLOSE_TPL,
    OPEN_LINK,
    CLOSE_LINK,
    TOOL_SUMMARY_TAG,
    HINDI_MONTHS,
    REF_HEADINGS_LIST,
    TARGET_CHECK_CATEGORIES,
    MAINTENANCE_TEMPLATE_ALIASES,
    SHORTHAND_BACKREFS,
    VIDEO_HOSTS,
    IGNORED_ARCHIVE_HOSTS,
    IDENTIFIER_TYPES
};
// @bundle-ignore-end
