// @ts-check
const { expect } = require('@playwright/test');
const { info } = require('./store');
const { FORM_KEY, fillCart } = require('./shopper');

/*
 * A guest in Luma's checkout, which a Hyvä theme without a checkout of its own gets too. Knockout draws a control and
 * binds it in one go, so one that is there works. What is waited for is the data behind it.
 */

const ADDRESS = {
    firstname: 'Gus',
    lastname: 'Guest',
    'street[0]': '1 Example Street',
    city: 'Austin',
    postcode: '78701',
    telephone: '5125550100'
};

const nothingLoads = (page) => expect(page.locator('.loading-mask:visible')).toHaveCount(0, { timeout: 60_000 });

/** Wait until this is true in the page. A script that has not been loaded yet is an error in it, and not the end. */
const until = (page, message, check) =>
    expect.poll(() => page.evaluate(check).catch(String), { message, timeout: 60_000 }).toBe(true);

/** In developer mode Magento makes the files of the checkout when they are first asked for. */
async function makeFiles(browser) {
    const page = await browser.newPage();
    await fillCart(page);
    await page.goto('/checkout/');
    await page.waitForLoadState('networkidle', { timeout: 300_000 });
    await page.close();
}

/** The shopper goes to the checkout, by its address or as `go` does. */
async function openCheckout(page, go = () => page.goto('/checkout/')) {
    await go();
    await until(page, 'the address can be filled in', () => {
        const isThere = (name) =>
            window['require']('uiRegistry').has(
                `checkout.steps.shipping-step.shippingAddress.shipping-address-fieldset.${name}`
            );
        // Magento removes the loader when all scripts are there.
        const isLoaded = document.querySelector('#checkout') && !document.querySelector('#checkout-loader');
        return Boolean(isLoaded) && isThere('postcode') && isThere('country_id');
    });
}

/** The text of the order comment that the checkout page was made with. */
const textItCameWith = (page) => page.evaluate(() => window['checkoutConfig'].bluefairyOrderComments.textValue || '');

/**
 * Order the cart of this browser with this payment, as a checkout does, but without its page: through Magento's REST
 * API. Luma's page would add its own order comment fields. Returns the answer of the store.
 */
async function orderWith(page, paymentMethod) {
    const html = await (await page.request.get('/checkout/')).text();
    const config = JSON.parse(/window\.checkoutConfig = (\{.*\});/.exec(html)?.[1] || '{}');
    const cart = config.quoteData?.entity_id;
    expect(cart, 'the checkout names the cart of the guest').toMatch(/^\w{32}$/);
    return orderCart(page, `guest-carts/${cart}`, { email: 'guest@example.com', paymentMethod });
}

/** The same for the customer who is logged in. */
const orderAsCustomer = (page, paymentMethod) => orderCart(page, 'carts/mine', { paymentMethod });

async function orderCart(page, cart, payment) {
    const { 'street[0]': street, ...rest } = ADDRESS;
    const address = { ...rest, street: [street], region: 'Texas', region_code: 'TX', region_id: 57, country_id: 'US' };
    // With this header the API knows a customer by the session of the browser.
    const headers = { 'X-Requested-With': 'XMLHttpRequest' };
    const post = (what, data) => page.request.post(`/rest/default/V1/${cart}/${what}`, { data, headers });
    const shipping = await post('shipping-information', {
        addressInformation: {
            shipping_address: address,
            billing_address: address,
            shipping_carrier_code: 'flatrate',
            shipping_method_code: 'flatrate'
        }
    });
    expect(shipping.status(), await shipping.text()).toBe(200);
    return post('payment-information', { ...payment, billingAddress: address });
}

/** A new customer, logged in with this browser. Before anything is put into the cart: a login makes a new form key. */
async function logIn(page) {
    const email = `customer-${Date.now()}@example.com`;
    const password = 'Walkthrough-1-Password';
    const { firstname, lastname } = ADDRESS;
    const made = await page.request.post('/rest/default/V1/customers', {
        data: { customer: { email, firstname, lastname }, password }
    });
    expect(made.status(), await made.text()).toBe(200);
    await page.context().addCookies([{ name: 'form_key', value: FORM_KEY, url: info.base }]);
    const answer = await page.request.post('/customer/account/loginPost/', {
        form: { form_key: FORM_KEY, 'login[username]': email, 'login[password]': password }
    });
    expect(answer.status()).toBe(200);
    const known = await page.request.get('/customer/account/edit/');
    // A visitor is sent to the login page instead. The page writes the @ as &#x40;, so only the part before it is looked for.
    expect(new URL(known.url()).pathname, 'the customer is logged in').toBe('/customer/account/edit/');
    expect(await known.text(), 'as the new customer').toContain(email.split('@')[0]);
}

/** The address, the shipping and the way to pay. Returns the comment fields, which are beside the last. */
async function goToPayment(page) {
    const address = page.locator('#checkout-step-shipping');
    await address.locator('input[name="username"]').fill('guest@example.com');
    for (const [name, value] of Object.entries(ADDRESS)) {
        await address.locator(`input[name="${name}"]`).fill(value);
    }
    await address.locator('select[name="country_id"]').selectOption('US');
    await address.locator('select[name="region_id"]').selectOption({ label: 'Texas' });
    // Every change of the address makes Magento ask for the rates again, after a while.
    await until(page, 'the shipping rates of the address are there', () => {
        const service = window['require']('Magento_Checkout/js/model/shipping-service');
        const quote = window['require']('Magento_Checkout/js/model/quote');
        const rates = service.getShippingRates()();
        return (
            !service.isLoading() &&
            rates.some((rate) => rate.carrier_code === 'flatrate') &&
            quote.shippingAddress()?.postcode === '78701'
        );
    });
    await nothingLoads(page);
    await page.locator('#checkout-shipping-method-load input[value="flatrate_flatrate"]').check();
    await until(page, 'the shipping method is chosen', () => {
        const quote = window['require']('Magento_Checkout/js/model/quote');
        return quote.shippingMethod()?.carrier_code === 'flatrate';
    });
    await nothingLoads(page);
    await page.locator('#shipping-method-buttons-container button.continue').click();
    await expect(page.locator('#checkout-step-payment')).toBeVisible();
    await nothingLoads(page);
    await Promise.all([
        page.waitForResponse((answer) => answer.url().includes('/set-payment-information') && answer.ok()),
        page.locator('#checkmo').check()
    ]);
    await nothingLoads(page);
    const step = page.locator('#checkout-step-payment');
    return { step, option: step.locator('#order_comment_dropdown'), text: step.locator('#order_comment_text') };
}

/** Returns the number of the order, and the part of the page that says it. */
async function placeOrder(page) {
    const button = page.locator('.payment-method._active button.checkout');
    // Magento ignores the click while the button has this class.
    await expect(button).not.toHaveClass(/(^|\s)disabled(\s|$)/);
    await button.click();
    await page.waitForURL(/\/checkout\/onepage\/success/);
    const thanks = page.locator('.checkout-success');
    await expect(thanks).toContainText(/Your order # is:\s*\d+/);
    return { thanks, number: String(/Your order # is:\s*(\d+)/.exec(await thanks.innerText())?.[1]) };
}

module.exports = {
    makeFiles,
    openCheckout,
    textItCameWith,
    orderWith,
    orderAsCustomer,
    logIn,
    goToPayment,
    placeOrder
};
