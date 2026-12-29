# Walkthrough of the order comments on a Hyvä store

What a shopper does with the order comments and must see, on a Hyvä store with a strict security policy and on one with
Magento's permissive one. Each of the two with the full page and block caches off, and again with both on.

**The cart page**, `specs/cart.spec.js`:

1. The shopper picks an option and types a comment, sees the count go down, "Saving..." and then "Saved", and finds both
   again after a reload.
2. A comment that was cleared stays empty.
3. A save the store refuses says "Could not save. Please try again.", and the next one works.
4. An error page instead of an answer says so too.
5. A shopper who leaves right after typing finds the comment again.
6. The fields go on working when the cart updates itself after a new quantity.
7. A store with only the dropdown shows the messages too.
8. A save that failed keeps its message, the store's own one if there is one, and is sent again when the shopper leaves
   the field.
9. A text typed while the cart updates itself stays on the page and in the store.
10. A comment with line breaks comes back whole at the limit.
11. A shopper who clicks a link right after typing finds the comment again.
12. With the cart open in two tabs, the newer comment of one is not written over when the cart of the other loads again.
13. An option picked and a text typed while the page is still loading, before Alpine has started, are kept and saved.
14. A shopper who is typing when the cart updates itself goes on in the new field, with the caret at the same place. One
    who has left the field is not taken back to it.
15. After the merchant lowered the limit, the shopper reads how many characters the comment is too long, until it is
    short enough. An option without a label shows its value, and an empty row is no option.
16. A save with a form key that is no longer valid gets the store's own message, and the next one works.

**The checkout fields**, `specs/checkout.spec.js`, on a page of their own (see below):

1. They show the comment of the cart, and the count follows the typing.
2. The payment gets what the shopper entered.
3. A field the shopper cleared is sent as empty, and one they left alone is not sent.
4. A comment that the cart page saves only after these fields were made is on the order. The order is placed through
   Magento's REST API, with the payment the fields made.
5. An order without a required comment is refused, in the same way.

**The page of an order**, `specs/order-page.spec.js`: a customer finds the option and the text, line by line, above the
order information, and the page to print has them too. The order is placed through Magento's REST API.

**What was entered and what the order has**, `specs/order.spec.js`, on the cart page of the theme and in Luma's checkout,
which a Hyvä theme without a checkout of its own hands the shopper to:

1. A text that looks like HTML is cut by the store: the shopper sees what is left and a message, and the same text after
   a reload. "I <3 you" is kept whole.
2. An option the merchant has removed meanwhile: the shopper sees no choice and the message.
3. A comment that is saved only after the checkout page was made is on the order. The save waits in the store, and the
   test sees that the page was made without the comment.
4. A comment cleared at the checkout is not on the order.
5. A shopper who goes to the checkout right after typing has the comment on the order.
6. A shopper empties a saved text and clicks "Proceed to Checkout" at once. The save waits in the store until the
   checkout is there, so its page was made with the old text. It shows an empty field, and the order has no comment.
7. The same with a changed text: the checkout shows the new one, and the order has it.

These seven need a base module that answers a save with what it kept, that sends only changed fields from its checkout,
and whose checkout takes over what the cart page hands it: see `--base`.

Each of the tests in the first three files ends with: no error in the browser's console, no refused script, no answer that is an error.
One page is left out of that: in `hyva-strict-cached`, the page test 5 leaves to. Magento serves it from its cache without
the hashes of its inline scripts, so the browser refuses them. It has no comment fields.
`specs/watching.spec.js` plants an inline script and an error, and shows that both would have been noticed.

**Luma**, `specs/luma.spec.js`:

1. A Luma cart has the fields of the base module and not these.
2. With Order Comments switched off, the checkout has no comment fields and the order is sent without a comment, although
   each field keeps its own Yes. Switched on, the same checkout has both.
3. A comment that starts with an empty line keeps it after a reload. For Hyvä that is part of test 10 of the cart page.

That is 23 tests in each of the four Hyvä themes and 3 in Luma, and the 7 with orders in the two Hyvä themes without
the caches and in Luma: 116.

## The checkout fields are not tested inside Hyvä Checkout

`rig/stand-in` is a small module for the throwaway store only. Its page, `/ocstandin/`, has a plain list of blocks with
the name `hyva.checkout.payment.method.list`, and the package's own checkout layout puts the fields into it. The test
then sends the event `checkout:payment:before-submit` itself. So it shows that the fields work under both policies and
what they add to a payment. It does not show that Hyvä Checkout has that block, that it sends that event, or that the
fields start when it adds them to a page that is already open.

## Run it

On a developer machine, with the rig started. `RIG_HOME` is a checkout of `magento-rig`. Nothing is tested on the
developer machine. The rig gets the commit from GitHub, so commit and push first.

```
RIG_HOME=/path/to/magento-rig E2E_RUNS=/path/to/run-folders bash Test/Playwright/rig/walk.sh
```

`--install` names the install that is copied: 249 (the default) or 248. It must have the rig's Hyvä store views, `hyva`
and `hyvans`, and run in developer mode: only then does Magento say whether a page came from its cache. The base module
is the newest release its repositories offer, or the pushed commit of a checkout of its repository:

```
bash Test/Playwright/rig/walk.sh --base /path/to/module-order-comments
```

`summary.txt` names its version, and the commit. The rig needs the deploy key of that repository, because it is private.
`installed.txt` lists what was added to the store, with the one security advisory that is allowed there and why.

The command fetches the commit on the rig, copies the install to a throwaway store, installs the package a merchant
would get, runs the tests, copies the record back and drops the store. The record is in `$E2E_RUNS/<UTC>-<commit>/`:
`summary.txt`, `report/` (Playwright's report and `results.json`), `screenshots/` (`<spec>-<step>-<theme>.png`) and
`log.txt`.

The exit status is 0 only when all tests ran (116, or 40 with `--minify`), passed and have a picture, and the
store is gone again. A new test changes the numbers in `rig/run-folder.js` and `rig/box.sh`. When the run stops before it starts, for example because
the rig's queue gives it no turn, the command says `NOT RUN`, keeps the exit status and leaves no folder.
Before the first test, `rig/can-buy.js` puts the product into a cart and looks for the comment fields there. When that
fails, the run ends at once and `log.txt` says why. A run also ends after three failed tests; the rest then counts as
skipped. A `--break` has no such limit.
Look at the pictures. A test sees that a text is there, not that it is readable. The store has the stylesheet Hyvä
ships, not one built with this module's templates. The templates use only classes that it has.

The product and the comments are made up, and the copy has Magento's mail switched off.

### With Minify Html

`--minify` runs `hyva-strict` and `luma`, 40 tests, with Magento's **Minify Html** on. Magento then takes comments and
line breaks out of every template, which can break one. It does not do so in developer mode, so the store is put in the
default mode. The run also fails when Magento did not make and use the minified file of one of the four templates:
`summary.txt` has a line `minified=` for each. The setting is made in the throwaway store only, and goes with it.

## See it fail

| | What is changed in the package | Red |
| :--- | :--- | :--- |
| `--break old-templates` | The templates from before they were written for a strict policy | Strict: all but the planted one and the order page, at "the comment fields are on the page". Permissive: the same tests, because the script throws an error on every page with the fields |
| `--break unregistered` | The scripts are not registered with Hyvä | Strict: all but the planted one and the order page, at "the script of the comment fields has started". Permissive: none |
| `--break unasked` | The templates from before they asked what the store had kept. Needs the `--base` of a green run | Both: `order` 1 and 2 at "the shopper is told that a part was not kept", 6 and 7 at "the store has the save, and keeps it waiting", because these templates sent nothing on leaving; and `checkout` 2 at "the store is told of the fields", 3 at "only the changed field is sent" and 4 at "the order has the late comment"; `cart` 14 as below, 15 at "the shopper is told how much too long it is" and 16 at "the store answers the save itself" |
| `--break unfocused` | The cart does not give the focus back after an update | Both: `cart` 14 at "the shopper is still in the text field". When it stays green, Hyvä keeps the focus by itself and that code is not needed |

The break `unasked` runs the tests of `order.spec.js` too, the others do not. A break runs in `hyva-strict` and `hyva-permissive`. The exit status is 0 only when exactly these tests failed.
`summary.txt` then says `BREAK CAUGHT`, and names the failed tests under the totals. Anything else is not 0.

`unasked` stops tests 6 and 7 of `order.spec.js` before they reach the checkout. What shows that they catch their fault is
a run with `--base` at the commit before the checkout took anything over, `1270810`. On 29 December 2026, with this
package at `8367539`, on install 249: in Luma both failed, in `hyva-strict` test 6 did, each at "the checkout shows what
the shopper left", with the old text in the field. The other 35 tests that ran passed. The run then ended at its third
failure, so test 7 did not run in `hyva-strict`.

## What it makes on the rig

| | |
| :--- | :--- |
| Folder | `~/uat-order-comments-hyva/<run>`, removed when the record has been copied back |
| Store | `~/shots/ochuat_<YYMMDD>_<HHMMSS>`, a copy of the install |
| Database | `shot_ochuat_<YYMMDD>_<HHMMSS>` |
| Search indexes | those whose name starts with `shot_ochuat_<YYMMDD>_<HHMMSS>_` |
| Port | one, 30000 to 34999, on the rig itself only |

All but the first are removed when the run ends, also when it fails. If that does not work, the exit status is not 0.
During the run the queue lock is held and the cron jobs of the installs are paused; both are given back. `UAT_KEEP=1`
keeps the store and the folder, and the output ends with the command that removes the store.
