<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\ViewModel;

use BlueFairy\OrderCommentsHyva\ViewModel\CartMark;
use Magento\Checkout\Model\Session as CheckoutSession;
use Magento\Quote\Model\Quote;
use PHPUnit\Framework\TestCase;

class CartMarkTest extends TestCase
{
    /** The base module makes the same mark in a class of its own, and its test has the same two examples. */
    public function testTheMarkIsOfTheCartAndItsCustomer(): void
    {
        self::assertSame('7845146e9a807c6e67a2822c07733e6becc08bf2ffbb3011b1c8fa507e67a594', $this->markOf('42', '7'));
        self::assertSame('1212d7144744cadd17152589b951045df4b1338296b70f4fd5782c506e9f872e', $this->markOf(42, null));
    }

    public function testWithoutACartThereIsNoMark(): void
    {
        self::assertSame('', $this->markOf(null, null));

        $session = $this->createStub(CheckoutSession::class);
        $session->method('getQuote')->willThrowException(new \Error('undefined method'));
        self::assertSame('', (new CartMark($session))->get());
    }

    private function markOf(int|string|null $cartId, int|string|null $customerId): string
    {
        $quote = $this->createStub(Quote::class);
        $quote->method('getData')->willReturnMap([
            ['entity_id', null, $cartId],
            ['customer_id', null, $customerId],
        ]);
        $session = $this->createStub(CheckoutSession::class);
        $session->method('getQuote')->willReturn($quote);

        return (new CartMark($session))->get();
    }
}
