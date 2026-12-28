// @ts-check
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

/** What rig/box.sh wrote for this run: the address and folder of the store, its PHP and its product. */
const info = JSON.parse(fs.readFileSync(String(process.env.UAT_RIG), 'utf8'));

/** The themes of the walkthrough, and the folder each one's files are served from. */
const THEMES = {
    'hyva-strict': 'Hyva/default-csp',
    'hyva-permissive': 'Hyva/default',
    'hyva-strict-cached': 'Hyva/default-csp',
    'hyva-permissive-cached': 'Hyva/default',
    luma: 'Magento/luma'
};
const CACHED = '-cached';
const isStrict = (theme) => theme.startsWith('hyva-strict');

/** A page of the installs that the full page cache keeps. Not the contact page: Magento's captcha keeps that out. */
const CACHED_PAGE = '/customer-service';

/** Order Comments as the walkthrough has it: both fields, on the cart page too, at most 120 characters. */
const SETTINGS = {
    'general/enabled': '1',
    'general/show_on_cart': '1',
    'dropdown/enabled': '1',
    'dropdown/required': '0',
    'dropdown/label': 'Delivery preference',
    'dropdown/placeholder': 'Please select...',
    'dropdown/values': JSON.stringify({
        _1: { value: 'door', label: 'Leave at the door' },
        _2: { value: 'neighbour', label: 'Leave with a neighbour' }
    }),
    'text/enabled': '1',
    'text/required': '0',
    'text/label': 'Order instructions',
    'text/char_limit': '120'
};

/** Run a PHP program in the store to its end, and return what it printed. Anything but exit status 0 is an error. */
function run(args, input = '') {
    const done = spawnSync(info.php, ['-d', 'memory_limit=2G', ...args], {
        cwd: info.root,
        input,
        encoding: 'utf8',
        timeout: 300_000,
        maxBuffer: 64 * 1024 * 1024
    });
    if (done.status !== 0) {
        throw new Error(`${args.join(' ')} ended with ${done.status}:\n${done.stdout}\n${done.stderr}`);
    }
    return done.stdout;
}
const inStore = (command, data) =>
    run([path.join(__dirname, '..', 'rig', 'store.php'), String(process.env.UAT_RIG), command], JSON.stringify(data));

const HOLD = path.join(info.root, 'var', 'walkthrough-hold');

/** The settings of the walkthrough, with these changes. No save is held, also when a test ended while it held one. */
function configure(changes = {}) {
    fs.rmSync(HOLD, { force: true });
    const settings = { ...SETTINGS, ...changes };
    inStore(
        'settings',
        Object.fromEntries(Object.entries(settings).map(([name, value]) => [`bluefairy_ordercomments/${name}`, value]))
    );
    run(['bin/magento', 'cache:clean', 'config']);
}

/** The order comment of an order, by its { number } or its { id }: { option, text }, '' for none. */
function commentOfOrder(order) {
    const { option, text } = JSON.parse(String(inStore('order', order).trim().split('\n').pop()));
    return { option: option ?? '', text: text ?? '' };
}

/**
 * From now on a save of the cart page waits in the store (rig/stand-in/registration.php), until letGo() is called. The
 * requests are left alone, so this also works for one that the browser sends while it leaves the page.
 */
function holdSaves() {
    const count = (what) =>
        fs.existsSync(`${HOLD}.log`) ? fs.readFileSync(`${HOLD}.log`, 'utf8').split(what).length - 1 : 0;
    fs.rmSync(`${HOLD}.log`, { force: true });
    fs.writeFileSync(HOLD, '');
    return {
        come: () => count('come'),
        ended: () => count('ended'),
        letGo: () => fs.rmSync(HOLD, { force: true })
    };
}

/** Give the store this theme and its caches, and see that it has them. Does nothing when it has them already. */
async function useTheme(theme) {
    const mark = `${process.env.UAT_RIG}.theme`;
    if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === theme) {
        return;
    }
    fs.rmSync(mark, { force: true });
    const isCached = theme.endsWith(CACHED);
    inStore('theme', { theme: theme.replace(CACHED, '') });
    run(['bin/magento', isCached ? 'cache:enable' : 'cache:disable', 'full_page', 'block_html']);
    run(['bin/magento', 'cache:flush']);

    for (const page of ['/checkout/cart/', CACHED_PAGE]) {
        await filesAreReady(page, theme);
    }
    await get(CACHED_PAGE);
    const cache = (await get(CACHED_PAGE)).headers.get('x-magento-cache-debug');
    if ((cache === 'HIT') !== isCached) {
        throw new Error(`${theme}: the full page cache answered ${cache} for ${CACHED_PAGE}`);
    }
    fs.writeFileSync(mark, theme);
}

async function get(page) {
    const answer = await fetch(`${info.base}${page}`);
    if (!answer.ok) {
        throw new Error(`${page} answered ${answer.status}`);
    }
    return { headers: answer.headers, html: await answer.text() };
}

/**
 * The page has this theme and its security policy, and every stylesheet and script it names can be had. In developer
 * mode Magento makes a file when it is first asked for. That answer can come as text/plain, which a browser refuses.
 */
async function filesAreReady(page, theme) {
    const { headers, html } = await get(page);
    if (!html.includes(`/frontend/${THEMES[theme]}/`)) {
        throw new Error(`${page} does not have the theme ${THEMES[theme]}`);
    }
    if (headers.has('content-security-policy') !== isStrict(theme)) {
        throw new Error(`${theme}: ${page} ${isStrict(theme) ? 'does not enforce' : 'enforces'} a security policy`);
    }
    const styles = [...html.matchAll(/<link\b[^>]*>/gi)]
        .map(([tag]) => tag)
        .filter((tag) => /\brel=["']?stylesheet/i.test(tag))
        .map((tag) => /\bhref=["']([^"']+)/i.exec(tag)?.[1])
        .filter((href) => href !== undefined);
    const scripts = [...html.matchAll(/<script\b[^>]*?\ssrc=["']([^"']+)/gi)]
        .map(([, src]) => src)
        .filter((src) => src.startsWith(`${info.base}/static/`));
    if (styles.length === 0 || scripts.length === 0) {
        throw new Error(`${page} names ${styles.length} stylesheets and ${scripts.length} scripts`);
    }
    for (const href of styles) {
        await ready(new URL(href, info.base).href, 'text/css');
    }
    for (const src of scripts) {
        await ready(src, 'application/javascript');
    }
}

/** Ask for a file of the theme until it comes with this type. */
async function ready(url, type) {
    let seen = '';
    for (let attempt = 0; attempt < 6; attempt++) {
        const answer = await fetch(url);
        const { length } = await answer.text();
        seen = `${answer.status}, ${answer.headers.get('content-type')}, ${length} characters`;
        if (answer.ok && length > 0 && answer.headers.get('content-type')?.startsWith(type)) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
    throw new Error(`${url} did not come as ${type}: ${seen}`);
}

module.exports = { info, THEMES, CACHED, CACHED_PAGE, isStrict, configure, useTheme, commentOfOrder, holdSaves };
