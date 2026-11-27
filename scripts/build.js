'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_OUT_FILE = path.join(ROOT_DIR, 'dist', 'DupRefFixer.js');

const MODULE_ORDER = [
    'src/core/constants.js',
    'src/core/wikitextRanges.js',
    'src/core/urlAndIds.js',
    'src/core/similarity.js',
    'src/core/differentiation.js',
    'src/core/refParser.js',
    'src/core/templateOps.js',
    'src/core/wikitextFixer.js',
    'src/mw/apiClient.js',
    'src/dom/visualPreview.js',
    'src/dom/domScanner.js',
    'src/dom/onPageChecker.js',
    'src/ui/worklist.js',
    'src/ui/specialPageState.js',
    'src/ui/specialPageUI.js',
    'src/ui/bootstrap.js'
];

/**
 * Strip CommonJS bundle-ignore blocks and per-file 'use strict'; headers.
 * @param {string} source
 * @param {string} relPath
 * @returns {string}
 */
function stripModuleForBundle(source, relPath) {
    let text = String(source).replace(/\r\n/g, '\n');

    const startMatches = text.match(/^[ \t]*\/\/[ \t]*@bundle-ignore-start[ \t]*$/gm) || [];
    const endMatches = text.match(/^[ \t]*\/\/[ \t]*@bundle-ignore-end[ \t]*$/gm) || [];
    if (startMatches.length !== endMatches.length) {
        throw new Error(
            `Unbalanced @bundle-ignore markers in ${relPath}: ` +
            `${startMatches.length} start vs ${endMatches.length} end`
        );
    }

    text = text.replace(
        /^[ \t]*\/\/[ \t]*@bundle-ignore-start[ \t]*\n[\s\S]*?^[ \t]*\/\/[ \t]*@bundle-ignore-end[ \t]*(?:\n|$)/gm,
        ''
    );

    if (/@bundle-ignore-(?:start|end)/.test(text)) {
        throw new Error(`Leftover @bundle-ignore marker in ${relPath} after stripping`);
    }

    text = text.replace(/^[ \t]*(['"])use strict\1;[ \t]*\n*/g, '');
    text = text.replace(/^\n+|\n+$/g, '');

    return text;
}

/**
 * Concatenate modules into a single Wikipedia-ready IIFE wrapped in // <nowiki> ... // </nowiki>.
 * @param {object} [options]
 * @param {string} [options.rootDir]
 * @param {string} [options.outFile]
 * @param {boolean} [options.write]
 * @returns {{ outFile: string, code: string, moduleCount: number, byteLength: number, lineCount: number }}
 */
function buildBundle(options) {
    const opts = options || {};
    const rootDir = opts.rootDir || ROOT_DIR;
    const outFile = opts.outFile || DEFAULT_OUT_FILE;
    const shouldWrite = opts.write !== false;

    const chunks = [];
    for (let i = 0; i < MODULE_ORDER.length; i++) {
        const relPath = MODULE_ORDER[i];
        const absPath = path.join(rootDir, relPath);
        if (!fs.existsSync(absPath)) {
            throw new Error(`Missing required source module: ${relPath} (${absPath})`);
        }
        const raw = fs.readFileSync(absPath, 'utf8');
        const stripped = stripModuleForBundle(raw, relPath);
        if (!stripped) {
            throw new Error(`Module ${relPath} became empty after stripping`);
        }
        chunks.push(`// === Module: ${relPath} ===\n${stripped}`);
    }

    const header = [
        '// <nowiki>',
        '/**',
        ' * DupRefFixer.js — Unified Duplicate Reference Manager (Hindi Wikipedia)',
        ' * Built from modular sources under src/ — do not edit dist/DupRefFixer.js manually.',
        ' */',
        '(function (window, document, mw, $) {',
        "'use strict';"
    ].join('\n');

    const footer = [
        '})(window, document, mw, jQuery);',
        '// </nowiki>',
        ''
    ].join('\n');

    const code = `${header}\n\n${chunks.join('\n\n')}\n\n${footer}`;

    validateBundleString(code);

    if (shouldWrite) {
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, code, 'utf8');
        execFileSync(process.execPath, ['-c', outFile], { stdio: 'pipe' });
    }

    return {
        outFile,
        code,
        moduleCount: MODULE_ORDER.length,
        byteLength: Buffer.byteLength(code, 'utf8'),
        lineCount: code.split('\n').length
    };
}

/**
 * Validate bundle invariants before writing/releasing.
 * @param {string} code
 */
function validateBundleString(code) {
    const trimmed = code.trim();
    const lines = trimmed.split('\n');
    if (lines[0] !== '// <nowiki>') {
        throw new Error(`Bundle validation failed: first line must be "// <nowiki>", got "${lines[0]}"`);
    }
    if (lines[lines.length - 1] !== '// </nowiki>') {
        throw new Error(`Bundle validation failed: last line must be "// </nowiki>", got "${lines[lines.length - 1]}"`);
    }
    if (code.includes('require(')) {
        throw new Error('Bundle validation failed: found forbidden "require(" in bundled output');
    }
    if (code.includes('module.exports')) {
        throw new Error('Bundle validation failed: found forbidden "module.exports" in bundled output');
    }
    if (code.includes('@bundle-ignore')) {
        throw new Error('Bundle validation failed: found leftover "@bundle-ignore" marker in bundled output');
    }

    // Syntax check via vm.Script (throws SyntaxError on invalid JS)
    new vm.Script(code, { filename: 'DupRefFixer.js' });
}

function main() {
    const result = buildBundle();
    console.log(
        `Built ${path.relative(ROOT_DIR, result.outFile)} from ${result.moduleCount} modules ` +
        `(${result.lineCount} lines, ${result.byteLength} bytes) — syntax & leak checks passed.`
    );
}

if (require.main === module) {
    try {
        main();
    } catch (err) {
        console.error(err && err.stack ? err.stack : String(err));
        process.exit(1);
    }
}

module.exports = {
    MODULE_ORDER,
    stripModuleForBundle,
    validateBundleString,
    buildBundle
};
