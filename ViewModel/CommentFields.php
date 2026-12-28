<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\ViewModel;

use Magento\Framework\View\Element\Block\ArgumentInterface;

/**
 * What the cart and the checkout fields show of the settings and of a stored comment.
 *
 * The base module has rules of its own for its default theme, but only in its newest releases. These are the same
 * rules, so that the fields work with every release that composer.json allows.
 */
class CommentFields implements ArgumentInterface
{
    /**
     * The options as the shopper is shown them.
     *
     * A row without a label shows its value. A row with neither would be a blank line in the list, and is left out.
     *
     * @param array<int, array<string, mixed>> $rows the rows of the setting
     * @return array<int, array{value: string, label: string}>
     */
    public function optionsToShow(array $rows): array
    {
        $options = [];

        foreach ($rows as $row) {
            $value = (string) ($row['value'] ?? '');
            $label = trim((string) ($row['label'] ?? ''));
            $label = $label !== '' ? $label : $value;

            if (trim($label) !== '') {
                $options[] = ['value' => $value, 'label' => $label];
            }
        }

        return $options;
    }

    /**
     * Whether one of the options can be stored with the order.
     *
     * A row without a value is shown when it has a label, but choosing it stores nothing. With only such rows a
     * required dropdown could never be filled in.
     *
     * @param array<int, array{value: string, label: string}> $options as from optionsToShow()
     * @return bool
     */
    public function hasStorableOption(array $options): bool
    {
        foreach ($options as $option) {
            if (trim($option['value']) !== '') {
                return true;
            }
        }

        return false;
    }

    /**
     * How many characters can still be typed, counted as the browser counts for maxlength.
     *
     * A line break is one character there, and one such as an emoji is two.
     *
     * @param string $text
     * @param int $limit
     * @return int
     */
    public function charactersLeft(string $text, int $limit): int
    {
        $length = intdiv(strlen((string) mb_convert_encoding($this->withPlainBreaks($text), 'UTF-16LE', 'UTF-8')), 2);

        return max(0, $limit - $length);
    }

    /**
     * How many characters the store would cut off, counted as the store counts: an emoji is one.
     *
     * A stored comment can be too long, because the limit can have been lowered since.
     *
     * @param string $text
     * @param int $limit
     * @return int
     */
    public function charactersTooMany(string $text, int $limit): int
    {
        return max(0, mb_strlen($this->withPlainBreaks($text), 'UTF-8') - $limit);
    }

    /**
     * The text with one character for each line break.
     *
     * @param string $text
     * @return string
     */
    private function withPlainBreaks(string $text): string
    {
        return str_replace(["\r\n", "\r"], "\n", $text);
    }
}
