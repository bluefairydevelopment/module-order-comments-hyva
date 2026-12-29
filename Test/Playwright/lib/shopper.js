// @ts-check
const { expect } = require('@playwright/test');
const { info, isStrict } = require('./store');

/* What a shopper does with the order comments and what they see, and what the browser says about the page meanwhile. */

const CART = '/checkout/cart/';
/** The page rig/stand-in makes. It has the checkout fields and is not a checkout. */
const STAND_IN = '/ocstandin/';
const SAVE = /\/bluefairy_ordercomments\/cart\/saveComment/;
const FORM_KEY = 'walkthrough00000';

/** From now on, everything that is wrong on a page of this tab: errors, refused scripts, answers that are errors. */
async function watch(page) {
    const problems = [];
    await page.exposeFunction('walkthroughViolation', (text) => problems.push(`policy violation: ${text}`));
    await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
            const report = /** @type {any} */ (window).walkthroughViolation;
            report(`${event.violatedDirective} ${event.blockedURI} ${event.disposition} ${event.sourceFile || ''}`);
        });
    });
    page.on('console', (message) => {
        // Alpine's CSP build says "unable to interpret" as a warning.
        if (message.type() === 'error' || (message.type() === 'warning' && /alpine/i.test(message.text()))) {
            problems.push(`console: ${message.text()}`);
        }
    });
    page.on('pageerror', (error) => problems.push(`page error: ${error}`));
    page.on('response', (response) => {
        if (response.status() >= 400 && response.url().startsWith(info.base)) {
            problems.push(`answer: ${response.status()} ${response.url()}`);
        }
    });
    return problems;
}

/** Nothing was wrong, except what the step itself caused. Each of these has to be there. */
async function expectClean(page, problems, caused = []) {
    // Alpine throws an error of a component from a timer.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
    const unexplained = problems.filter((problem) => !caused.some((pattern) => pattern.test(problem)));
    expect(unexplained, 'errors and policy violations on the page').toEqual([]);
    for (const pattern of caused) {
        expect(
            problems.some((problem) => pattern.test(problem)),
            `${pattern} is among: ${problems.join(' | ')}`
        ).toBe(true);
    }
}

/** Put the made-up product into the cart of this browser. Magento takes the form key of the cookie. */
async function fillCart(page) {
    await page.context().addCookies([{ name: 'form_key', value: FORM_KEY, url: info.base }]);
    const answer = await page.request.post(`${info.base}/checkout/cart/add/`, {
        form: { form_key: FORM_KEY, product: info.product.id, qty: 1 },
        maxRedirects: 0
    });
    expect(answer.status(), 'the product goes into the cart').toBe(302);
}

/**
 * From now on each page notes how far it was in going away when it sent a comment. Playwright hears of a request that
 * outlives its page at no certain time, so the order it hears of two requests in says nothing.
 */
async function noteLeaving(page) {
    await page.addInitScript(() => {
        let phase = 'open';
        for (const name of ['beforeunload', 'pagehide']) {
            window.addEventListener(name, () => (phase = name), { capture: true });
        }
        const send = window.fetch;
        const kept = 'walkthroughSaves';
        window.fetch = (...args) => {
            if (String(args[0]).includes('/cart/saveComment')) {
                sessionStorage.setItem(kept, `${sessionStorage.getItem(kept) || ''}${phase} `);
            }
            return send.apply(window, args);
        };
    });
}
/**
 * The comment first went out when the page was asked if it may go: the browser asks for the next one after that. When
 * the next page comes before the answer, Chrome calls the save failed, and the fields send it again on their way out.
 */
async function expectSentOnLeaving(page) {
    const saves = await page.evaluate(() => sessionStorage.getItem('walkthroughSaves'));
    const firstOnLeaving = /^beforeunload (pagehide )?$/;
    expect(saves, 'the comment was sent before the browser asked for the next page').toMatch(firstOnLeaving);
}

/** What a shopper sees of the comment fields on this page. */
function fieldsOn(page) {
    const panel = page.locator('.bluefairy-order-comment');
    const saying = (text) => panel.getByText(text, { exact: true });
    return {
        panel,
        option: panel.locator('select[name="order_comment_dropdown"]'),
        optionLabel: panel.locator('label[for$="order_comment_dropdown"]'),
        text: panel.locator('textarea[name="order_comment_text"]'),
        counter: panel.getByText('characters remaining'),
        tooLong: panel.getByText('too long. Please shorten it.'),
        saving: saying('Saving...'),
        saved: saying('Saved'),
        // After the label of the field it is about.
        cut: panel.getByText('Saved, but part of your comment could not be kept. Please check it.'),
        failed: saying('Could not save. Please try again.')
    };
}

/** Open a page with the fields on it, and wait until their script has started. */
async function openFields(page, theme, url, field = 'text') {
    const response = await page.goto(url);
    expect(response?.status()).toBe(200);
    await expectPolicy(response, theme);
    return fieldsAreReady(page, theme, field);
}
/** The fields can be seen. Their script may not have started yet. */
async function fieldsAreShown(page, field = 'text') {
    const fields = fieldsOn(page);
    await expect(fields[field], 'the comment fields are on the page').toBeVisible();
    return fields;
}
async function fieldsAreReady(page, theme, field = 'text') {
    const fields = await fieldsAreShown(page, field);
    await expect(fields.panel).toHaveCount(1);
    const hasStarted = async () => {
        const state = await fields.panel.evaluate((element) => Object.keys(element['_x_dataStack']?.[0] || {}));
        return state.includes('remainingChars');
    };
    await expect.poll(hasStarted, { message: 'the script of the comment fields has started' }).toBe(true);
    // Hyvä takes Alpine's CSP build when the policy refuses eval.
    await expect(page.locator('script[src*="alpine3-csp"]')).toHaveCount(isStrict(theme) ? 1 : 0);
    // Hyvä reads the shopper's own data after the page has loaded.
    await page.waitForLoadState('networkidle');
    return fields;
}

/** Open the cart page, in Luma too, and wait until the script of the fields has started. */
async function openCart(page, theme) {
    if (theme !== 'luma') {
        return openFields(page, theme, CART);
    }
    await page.goto(CART);
    const fields = await fieldsAreShown(page);
    const hasStarted = () => fields.text.evaluate((field) => Boolean(window['jQuery']?._data(field, 'events')?.input));
    await expect.poll(hasStarted, { message: 'the script of the comment fields has started' }).toBe(true);
    await page.waitForLoadState('networkidle');
    return fields;
}

/** The strict store refuses unknown inline scripts and eval. The other one enforces nothing. */
async function expectPolicy(response, theme) {
    const policy = (await response.headerValue('content-security-policy')) || '';
    if (!isStrict(theme)) {
        expect(policy).toBe('');
        return;
    }
    const scripts = /script-src [^;]*/.exec(policy)?.[0] || '';
    expect(scripts).not.toBe('');
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
}

/** The two values are in the fields, and they came with the page and not from the browser's memory. */
async function expectValues(fields, { option, label, text }) {
    await expect(fields.option).toHaveValue(option);
    await expect(fields.option.locator('option:checked')).toHaveText(label);
    await expect(fields.text).toHaveValue(text);
    expect(await fields.text.evaluate((field) => field['defaultValue'])).toBe(text);
    await expect(fields.option.locator('option[selected]')).toHaveCount(option === '' ? 0 : 1);
}

/*
 * The fields take a change only from a shopper who has clicked or pressed a key. Playwright's fill() and selectOption()
 * do neither, so the shopper clicks first. A click on the dropdown itself would open its list, one on its label does
 * not.
 */
async function write(fields, text) {
    await fields.text.click();
    await fields.text.fill(text);
}
async function pick(fields, label) {
    await fields.optionLabel.click();
    await fields.option.selectOption({ label });
}

/** Write over what is there, key by key, and see the counter follow and the message come when it is saved. */
async function typeAndSee(fields, text) {
    await expect(fields.saved).toBeHidden();
    // On a slow machine a pause between two keys is long enough for a save of its own: this is the one with it all.
    const sentIn = (request) => new URLSearchParams(request.postData() || '').get('order_comment_text');
    const hasItAll = (response) => SAVE.test(response.url()) && sentIn(response.request()) === text;
    const answer = fields.text.page().waitForResponse(hasItAll);
    await fields.text.selectText();
    await fields.text.pressSequentially(text);
    await expect(fields.counter).toHaveText(`${120 - text.length} characters remaining`);
    await answer;
    await expect(fields.saved).toBeVisible();
}

/**
 * "Saved" goes away after two seconds. From now on it stays on this page, so that a picture of it does not depend on
 * how fast the machine is: the timer is counted and not started.
 */
async function keepSaved(page) {
    await page.evaluate(() => {
        const start = window.setTimeout;
        window['keptTimers'] = 0;
        window['setTimeout'] = (run, delay, ...rest) => {
            if (delay === 2000) {
                window['keptTimers']++;
                return 0;
            }
            return start(run, delay, ...rest);
        };
    });
}

/** The picture of "Saved", after keepSaved(). */
async function pictureOfSaved(testInfo, step, fields) {
    await expect(fields.saved).toBeVisible();
    const kept = await fields.panel.evaluate(() => window['keptTimers']);
    expect(kept, 'the timer of "Saved" was kept').toBeGreaterThan(0);
    await picture(testInfo, step, fields.panel, fields.saved);
}

/** Keep every request for this on its way until the returned function is called. The store then answers it. */
async function hold(page, url) {
    let letGo = () => {};
    const gate = new Promise((resolve) => (letGo = () => resolve(undefined)));
    await page.route(url, async (route) => {
        await gate;
        await route.continue();
    });
    return letGo;
}

/**
 * A picture of one part of the page, for the run folder. What it is taken for, `shows`, is still there afterwards: a
 * message that went away meanwhile would leave a picture of an empty line. Hyvä fades
 * from one page to the next with a view transition: until it is over, a picture shows both pages on top of each other.
 */
async function picture(testInfo, step, part, shows = part) {
    const page = part.page();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const fading = async () => {
        const parts = await page.evaluate(() =>
            document.getAnimations().map(({ effect }) => String(/** @type {any} */ (effect)?.pseudoElement))
        );
        return parts.filter((part) => part.startsWith('::view-transition')).length;
    };
    await expect.poll(fading).toBe(0);
    const body = await part.screenshot({ animations: 'disabled' });
    expect(await shows.isVisible(), `the picture ${step} shows what it is taken for`).toBe(true);
    await testInfo.attach(`step ${step}`, { body, contentType: 'image/png' });
}

module.exports = {
    CART,
    STAND_IN,
    SAVE,
    FORM_KEY,
    watch,
    expectClean,
    fillCart,
    noteLeaving,
    expectSentOnLeaving,
    fieldsOn,
    openFields,
    openCart,
    fieldsAreShown,
    fieldsAreReady,
    expectValues,
    write,
    pick,
    typeAndSee,
    hold,
    keepSaved,
    pictureOfSaved,
    picture
};
