const { src, dest, parallel } = require('gulp'),
    uglify = require('gulp-uglify'),
    azure = require('gulp-deploy-azure-cdn'),
    argv = require('minimist')(process.argv.slice(2)),
    rename = require('gulp-rename'),
    sourcemaps = require('gulp-sourcemaps'),
    gclean = require('gulp-clean');
    const esbuild = require('esbuild');
	obfuscator = require('gulp-javascript-obfuscator');

async function buildSnippet() {
    return src(['snippet.js'])
        .pipe(sourcemaps.init())
        .pipe(uglify({
            keep_fargs: true,
            keep_fnames: true
        }))
        .pipe(obfuscator({
            compact: true,
            controlFlowFlattening: true,
            deadCodeInjection: true,
            debugProtection: true,
            disableConsoleOutput: true,
            stringArray: true,
            rotateStringArray: true,
            identifierNamesGenerator: 'mangled'
        }))
        .pipe(sourcemaps.write('.'))
        .pipe(rename(function (path) {
            if (!path.extname.endsWith('.map'))
                path.basename += '.min';
        }))
        .pipe(dest('dest'));
}

async function buildTrackerScript() {
    esbuild.build({
        entryPoints: ['ds.js'],
        outfile: 'dest/ds.min.js',
        bundle: true,
        minify: true,
        format: 'iife',
        target: ['es6'],
        globalName: 'DatopusScript',
        platform: 'browser',
        define: {
            // !!! Change for testing
            'process.env.CAPTURE_API_URL': JSON.stringify('https://api.datopus.io/capture/rrweb'),
            'process.env.API_BASE_URL': JSON.stringify('https://api.datopus.io'),
        }
    }).catch(() => process.exit(1));
}

async function clean() {
    return src('dest/**', { read: false })
        .pipe(gclean());
}

const buildAll = parallel(buildSnippet, buildTrackerScript);

module.exports = { upload, buildSnippet, buildTrackerScript, buildAll, clean }