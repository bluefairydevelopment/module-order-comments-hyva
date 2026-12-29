<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\ViewModel;

use Magento\Checkout\Model\Session as CheckoutSession;
use Magento\Framework\DataObject;
use Magento\Framework\View\Element\Block\ArgumentInterface;

/**
 * A mark of the shopper's cart: a hash of its number and the customer's, not a secret.
 *
 * The cart page hands its last entry to the checkout inside the browser, and the checkout takes it only with the same
 * mark. The base module makes the same mark in BlueFairy\OrderComments\Model\Quote\CurrentComment, but only in its
 * newest releases: change the two together. Neither page is kept in the full page cache.
 */
class CartMark implements ArgumentInterface
{
    /**
     * @param CheckoutSession $checkoutSession
     */
    public function __construct(
        private readonly CheckoutSession $checkoutSession
    ) {
    }

    /**
     * The mark, or '' when there is no cart. Without one nothing is handed over.
     *
     * @return string
     */
    public function get(): string
    {
        try {
            $quote = $this->checkoutSession->getQuote();
        } catch (\Throwable $e) {
            // The page is being made. It can do without the mark.
            return '';
        }
        if (!$quote instanceof DataObject) {
            return '';
        }
        $cartId = (int) $quote->getData('entity_id');

        return $cartId === 0 ? '' : hash('sha256', $cartId . '-' . (int) $quote->getData('customer_id'));
    }
}
