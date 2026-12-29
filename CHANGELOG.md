# Changelog — BlueFairy_OrderCommentsHyva

## 1.2.3 — 2026-12-29

### Fixed
- The customer's order page, and the page to print, show the comments in Hyvä's look, above the order information.
- When the character limit was lowered after a comment was stored, the counter said 0. It now says how many characters the comment is too long.
- An option without a label shows its value, and an empty row is no longer a blank choice. A dropdown whose options have no value is no longer marked as required.
- Cart page: a save with a form key that is no longer valid shows the store's own message.
- The borders of the fields have a contrast of at least 3:1 in Hyvä's default theme.
- **The order comment fields are now written for stores with a strict Content Security Policy** (no `unsafe-inline`, no `unsafe-eval`, as with Hyvä's `Hyva/default-csp` theme). Under such a policy the browser refused their script and no field appeared, without a message to the merchant. The scripts are now registered with Hyvä, and the templates use only what the CSP build of Alpine.js can read.
- The fields, their labels, options, limits and current values are part of the page's HTML. They no longer wait for a script to appear.
- The script of the fields no longer raises an error in the browser's console on every cart and checkout page.
- Cart page: a store with only the dropdown switched on now shows "Saving...", "Saved" and "Could not save. Please try again." too.
- Cart page: when a shopper changes something while an earlier save is still running, the newest values are saved last, and the message is about them.
- Cart page: a comment typed just before the shopper leaves the page is sent before the next page is asked for.
- A shopper who changed or emptied a comment on the cart page and went to the checkout at once could see the old comment there, while the order got the new one or was refused for an empty required field. The checkout now shows what the shopper left on the cart page in the same browser tab less than a minute before, and the order gets what the checkout shows. In Magento's default checkout this needs version 1.2.3 of Order Comments for Magento 2.
- Cart page: a comment that could not be saved is no longer forgotten. The message stays, and the comment is sent again with the next change, or when the shopper leaves the field or the page. An error page from the server counts as a failed save.
- Cart page: a save without an answer counts as failed after 20 seconds.
- Cart page: when the store says why it refused a comment, for example because the cart has expired, the shopper sees that reason.
- Cart page: a comment typed while the cart updates itself, for example after a new quantity, no longer disappears.
- Cart page: a shopper who is typing when the cart updates itself goes on in the field at the same place.
- Cart page: a line break counts as one character. A comment with line breaks could lose its end at the character limit, although the page said "Saved".
- Cart page: "Saving..." and "Saved" no longer move the cart up and down. A longer message can still do so when it needs a second line, as on a phone.
- The counter is announced with the text field, and required fields are marked with an asterisk.
- Cart page: the counter and the messages have more contrast.
- The classes of the templates are now also found by Hyvä themes built with Tailwind CSS 3. Rebuild the theme's CSS after the update.
- A theme that declares one of the two blocks again without its arguments no longer breaks the page. It shows no fields.
- The cart block and the checkout block are marked as not cacheable, so that a shopper's comment can never be kept in the full page cache.
- A dropdown that is switched on and has no options no longer shows an empty panel.
- Cart page: when the store keeps less than the shopper entered, because it removes what looks like HTML or because an option no longer exists, the field now shows what was kept, with the message "Saved, but part of your comment could not be kept. Please check it." Before, the page said "Saved" beside the old text. This needs a version of Order Comments for Magento 2 that reports what it kept. With an older one the page works as before.
- Cart page: a comment whose save got no answer is not sent again when the shopper comes back to the page with the browser's Back button. It could replace a newer one from the checkout. The message that it could not be saved stays until the shopper edits the field. It comes before a message about the other field.
- Checkout: a comment that is still being saved when the checkout opens is no longer cleared by the empty field there. Only a field the shopper changed at the checkout is sent. One that was cleared is sent as empty. So is an option from the cart that the store no longer offers. One exception: with a version of Order Comments for Magento 2 that does not know the new payment attribute `order_comment_offered`, an empty required field is always sent. It then still clears a comment that was saved too late, and the shopper is asked to fill in the field.

### Changed
- Cart page: the messages about a save are tied to the fields for screen readers, and the messages that a part of a comment could not be kept, or that a field shows what is saved in the cart, name the field.
- A screen reader announces when the character limit is reached.
- Cart page: an emptied required field no longer gets a red outline without an explanation. The cart may be left with an empty one; the order may not. A screen reader still announces the field as required.
- Checkout: the fields are as wide as the place they are in, also with a long option on a narrow screen.
- `composer.json` names `magento/module-quote`, which the checkout template uses, and `magento/module-checkout`, from which the package reads the shopper's cart, and its description names the cart page and the customer order page first.
- The README says what a theme with its own order page template must print for the comments to appear.
- The text area no longer has a placeholder. Its label says what it is for.
- The templates use only classes that the stylesheet of Hyvä's default theme has as delivered.
- Cart page: a picked option is saved after 0.3 seconds, and a text still after a pause of 0.8 seconds in the typing. Leaving the field saves both at once.
- Cart page: only the fields the shopper changed are sent with a save. The cart keeps its value for the others, also for a field that is switched off.
- Cart page: when the page has loaded, the fields show the text and the option the cart has. Older ones that the browser puts back into the fields, before the shopper has clicked or pressed a key, are not kept and not saved, and the page says: "The field shows what is saved in your cart. If you just entered something else, please enter it again." This undoes only the first such change of each field, and only until one second after the page has loaded, so that voice control can still enter a comment. When the shopper picks an option or changes the text of the cart while the page is still loading, that is kept and saved.
- Cart page: "Saved" goes away as soon as the shopper changes a field again.
- The functions `blueFairyOrderComment()` and `blueFairyCartOrderComment()` are no longer global. The Alpine components have the same names, `x-data="blueFairyOrderComment"` and `x-data="blueFairyCartOrderComment"`. A theme that overrides one of the two templates keeps its own copy, which needs the same changes to work under a strict policy.
- The README and `composer.json` say that the checkout fields have not been tested inside Hyvä Checkout. Test them on a staging store before you rely on them. The README also says what a checkout must have for the fields to appear.
- The package no longer contains the repository's `.gitignore`.

### Tests
- The check before a release tag accepts only a recorded result of the test server, for exactly the files and the version that are tagged.
- The browser walkthrough puts its made-up product into Magento's indexes itself, and stops at once when it cannot be bought or the comment fields are not in the cart. It also stops after three failed tests.
- The walkthrough reads from the page itself that a comment is sent on leaving, before the next page is asked for. The page can send it a second time on its way out.
- For the page that Magento caches, the walkthrough uses the customer service page. Magento does not cache the contact page. In the strict theme it does not judge the scripts of that page, which Magento itself serves without their hashes.
- The files of the browser walkthrough follow the Magento coding standard and are formatted with Prettier.
- A new test runs Magento's own template minifier (**Minify Html**) on every template and compares the page with the one of the template as it is. The walkthrough can run with Minify Html on.
- New tests read every template for what a strict policy refuses, run the two templates and their scripts, and walk through the cart page in a browser. The checkout fields are walked through on a test page, not in Hyvä Checkout.
- The test that keeps this module's templates inside Hyvä's Tailwind build now covers templates at any folder depth, and checks both styles of CSS comment.
- The test that looks for the templates' classes in the theme's own stylesheet also passes with the newer Hyvä theme on Magento 2.4.9, which has a class that the test took for one that no theme has.

## 1.2.2 — 2026-10-28

### Changed
- **This package is now free and open source, under the MIT licence.** `LICENSE.txt` is the MIT licence and `composer.json` declares `MIT`. Nothing in the code changes. The core package it extends, `bluefairy/module-order-comments`, keeps its own licence.
- It is now published from its own repository and installs from packagist.org: `composer require bluefairy/module-order-comments-hyva`.
- Adds a README: what the package does, its requirements (the Order Comments base module `^1.2.1` and the Hyvä theme), installation and licence.
- Every file's copyright notice now points to the MIT licence instead of reserving all rights.

## 1.2.1 — 2026-10-15

Follows the core package, `BlueFairy_OrderComments` 1.2.1. The Hyvä fields carry the `required` attribute, and the core package also enforces it on the server.

### Changed
- Requires `bluefairy/module-order-comments` `^1.2.1` (was `^1.2.0`), in step with the GraphQL package. This package calls nothing new in the core.
- Wording and comment clean-up.

## 1.2.0 — 2026-10-14

### Changed
- **Installs on Magento 2.4.8 and on PHP 8.3**, with the core package: `magento/framework` is `~103.0.8` (was `^103.0.9`) and `php` is `~8.3.0 || ~8.4.0 || ~8.5.0`.
- Requires `bluefairy/module-order-comments` `^1.2.0` (was `^1.1.0`), in step with the GraphQL package. This package calls nothing new in the core.
- Licence: the independent-contractor clause is reworded; the meaning is unchanged.

## 1.1.2 — 2026-09-25

### Fixed
- **The cart-page comment panel had no background or border colour in any Hyvä theme that does not load Hyvä's deprecated fallback tokens.** Its outer element used `bg-container-lighter` and `border-container-lighter`. Hyvä's default theme defines `container-*` only in `web/tailwind/utilities/fallback.css`, marked deprecated since Hyvä 1.3, and none of its own templates use them; a child theme that does not import that file has no rule for either class, so the panel rendered unstyled with no error anywhere. The panel now uses core Tailwind utilities that every build defines: `bg-white border border-gray-300`, the same stroke Hyvä's cart uses for its item dividers. A unit test now rejects any colour utility outside Tailwind's own palette, `container-*` by name

## 1.1.1 — 2026-09-25

### Fixed
- **The package now ships a licence, and it is the one composer.json declares.** `composer.json` has always said `proprietary`, and until 1.1.1 `bluefairy/module-order-comments-hyva` shipped no licence file at all — no grant, no restriction, no limitation of liability. `LICENSE.txt` is now the Blue Fairy Development LLC End User License Agreement, its Software definition names all three Order Comments packages. A template for attorney review, not legal advice

## 1.1.0 — 2026-09-10

### Added
- `composer.json`: a `suggest` for `hyva-themes/magento2-hyva-checkout`, naming it as required for the CHECKOUT comment fields specifically. This module's checkout layout adds the fields to the block `hyva.checkout.payment.method.list`. In a checkout without that block Magento ignores the reference and no fields appear, with no error. The cart-page integration needs only `hyva-themes/magento2-theme-module`. Declaring it makes an optional dependency visible instead of leaving half the package inert for reasons a merchant cannot see

### Fixed
- `view/frontend/layout/checkout_cart_index.xml` and `checkout_index_index.xml` are renamed to **`hyva_checkout_cart_index.xml`** and **`hyva_checkout_index_index.xml`**. A layout file under `view/frontend/layout/` merges into **every** frontend theme, not only Hyvä ones, and `checkout.cart.form.before` exists in the core Luma cart layout as well as the Hyvä one — so on a store serving a second, non-Hyvä store view this package rendered an Alpine template into a theme with no Alpine to interpret `x-data`: a comment box that looks present and does nothing, with no error anywhere. `Hyva\Theme\Observer\AddLayoutHandles` adds the `hyva_`-prefixed handle only when a Hyvä theme is active, so the prefix is what makes the file unreachable from a non-Hyvä theme; it is the usual way to scope a Hyvä layout file. The obvious alternative — passing `Hyva\Theme\Service\CurrentTheme` as a layout argument — is not available and must not be reintroduced: layout arguments are constructed during layout generation and resolving the design theme there re-enters it and 500s the page
- `view/frontend/templates/cart/order-comment.phtml`: gate on the master **Enable Order Comments** switch as well as Show on Cart Page. `depends` in `system.xml` hides the child field in the admin form without clearing its stored row, so a store that disabled the module kept rendering the cart fields while every order write path refused to carry what was typed into them. The checkout template in this same package had always gated correctly, so the two disagreed
- `OrderCommentsHyva` templates: the new `comment_values` layout argument is read null-safely. The templates gained a **second** required argument, and a merchant layout override that redeclares the block without it would have fatalled the cart page on `getDropdown() on null`. Our own layout always supplies it — there is a test asserting that — so the fallback covers third-party overrides only, where an unseeded field is a smaller failure than a dead page
- `view/frontend/templates/cart/order-comment.phtml`, `checkout/order-comment.phtml` and both layout files: the Alpine state is seeded from the quote via a new `comment_values` layout argument instead of from a literal `''`. A field that renders empty while a value is stored erases that value, because an empty field means "cleared" to the server. Within the cart page it also meant that returning to the cart and editing the text wiped the dropdown the shopper had chosen — and the empty field never showed them what they were about to lose
- `view/frontend/layout/checkout_cart_index.xml`: the cart-page comment fields now render. The block was attached to `checkout.cart.form`, whose template emits only three named children and silently discards anything else, so the advertised cart capture had never appeared on any theme. Attached to the `checkout.cart.form.before` container instead
- `Observer/RegisterModuleForHyvaConfig`, `etc/frontend/events.xml`, `view/frontend/tailwind/module.css`: register the module with Hyvä's Tailwind build. `npx hyva-sources` only discovers modules listed in `app/etc/hyva-themes.json`, and a module reaches that list by observing `hyva_config_generate_before` — without it, Tailwind never scanned this module's templates and every utility class used only here was purged from the compiled stylesheet

### Changed
- `composer.json`: `bluefairy/module-order-comments` raised from `^1.0.3` to `^1.0.4`. Both layout files pass `BlueFairy\OrderComments\Model\Quote\CurrentComment` as an `xsi:type="object"` argument, and that class does not exist in the published 1.0.3 — which `^1.0.3` admitted. Composer resolves the pair without complaint and the store then fails on a class that is not there. The GraphQL companion had the same defect and was corrected in the same release. The three packages are published from a single tag, but a merchant does not always receive a matched set: each resolves independently
- `composer.json`: `php` constraint corrected from `^8.3` to `~8.4.0 || ~8.5.0`; `bluefairy/module-order-comments` and `hyva-themes/magento2-theme-module` given real version ranges instead of `*`; added the previously undeclared `magento/framework`

## 1.0.3 — 2026-08-12

### Changed
- No changes in this module.

## 1.0.2 — 2026-08-12

### Fixed
- `view/frontend/templates/cart/order-comment.phtml`: replace `document.querySelector('input[name="form_key"]')` with `hyva.getFormKey()` — the previous approach could return an empty string if the input was not yet rendered, causing CSRF token to be missing from the save request
- `view/frontend/templates/cart/order-comment.phtml`: add error state (`error: false`) and display error message on failed save; add `$cleanup` in `init()` to cancel any pending debounce timer when the component is destroyed; add `aria-live="polite"` to status region
- `view/frontend/templates/cart/order-comment.phtml`: fix `:maxlength="false"` to `:maxlength="null"` — Alpine.js removes the attribute when bound to `null`; `false` is coerced to string `"false"` in some browsers
- `view/frontend/templates/checkout/order-comment.phtml`: remove redundant `x-init="init()"` — Alpine.js automatically calls `init()` when defined in the component data, causing double-invocation
- `view/frontend/templates/checkout/order-comment.phtml`: add `$cleanup` handler in `init()` to remove the `checkout:payment:before-submit` event listener when the component is destroyed; prevents listener accumulation on SPA navigations
- `view/frontend/templates/checkout/order-comment.phtml`: fix static label `for` attribute — was dynamically bound (`:for`) with a literal string, which is equivalent to a static attribute
- `view/frontend/templates/checkout/order-comment.phtml`: fix `:maxlength="false"` to `:maxlength="null"`; simplify `dropdownLabel` JS expression
- `etc/module.xml`: add `Hyva_Theme` to module sequence so this module always loads after the Hyva theme is registered
- `composer.json`: declare `hyva-themes/magento2-theme-module` as an explicit Composer dependency

## 1.0.0 — 2026-08-11

### Added
- Hyvä Checkout companion — renders dropdown and free-text comment fields within the Hyvä checkout flow
- Cart and checkout layout overrides and templates for comment field display
