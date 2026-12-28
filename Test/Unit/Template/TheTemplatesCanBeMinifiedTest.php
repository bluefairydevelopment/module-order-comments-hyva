<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use DOMXPath;
use Magento\Framework\Filesystem;
use Magento\Framework\Filesystem\Directory\ReadFactory;
use Magento\Framework\Filesystem\Directory\ReadInterface;
use Magento\Framework\Filesystem\Directory\WriteInterface;
use Magento\Framework\View\Template\Html\Minifier;
use ParseError;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * A store with "Minify Html" on does not run a template as it is written. Magento first takes out "//" comments and
 * puts most of the file on one line, with rules that know neither PHP nor JavaScript. Here Magento's own class does it.
 */
class TheTemplatesCanBeMinifiedTest extends TestCase
{
    use RendersTheTemplates;

    /** What the minifier makes of a file with this content. Only its files are stand-ins. */
    private function minified(string $content): string
    {
        $written = null;
        $source = $this->createStub(ReadInterface::class);
        $source->method('readFile')->willReturn($content);
        $sources = $this->createStub(ReadFactory::class);
        $sources->method('create')->willReturn($source);
        $target = $this->createStub(WriteInterface::class);
        $target->method('isExist')->willReturn(true);
        $target->method('writeFile')->willReturnCallback(
            static function (string $path, string $made) use (&$written): int {
                $written = $made;

                return strlen($made);
            }
        );
        $root = $this->createStub(ReadInterface::class);
        $root->method('getRelativePath')->willReturnArgument(0);
        $files = $this->createStub(Filesystem::class);
        $files->method('getDirectoryWrite')->willReturn($target);
        $files->method('getDirectoryRead')->willReturn($root);

        (new Minifier($files, $sources))->minify('/store/template.phtml');
        self::assertIsString($written, 'the minifier wrote no file');

        return $written;
    }

    /** Every template of the package, or the test below misses one. */
    public function testTheseAreAllTheTemplates(): void
    {
        $files = [];
        $view = dirname(__DIR__, 3) . '/view';
        $walk = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($view, \FilesystemIterator::SKIP_DOTS)
        );
        foreach ($walk as $file) {
            if ($file->getExtension() === 'phtml') {
                $files[] = $file->getPathname();
            }
        }
        $tested = array_map(static fn (array $data): string => self::pathOf($data[0]), self::bothTemplates());
        $tested[] = self::pathOf('order');
        self::assertEqualsCanonicalizing(array_values($tested), $files);
    }

    #[DataProvider('bothTemplates')]
    public function testTheMinifiedTemplateMakesTheSamePage(string $template): void
    {
        $written = (string) file_get_contents(self::pathOf($template));
        $minified = $this->minified($written);
        self::assertStringContainsString("\n// ", $written);
        self::assertStringNotContainsString("\n// ", $minified, 'the minifier did its work');
        // Throws an error when this is no PHP any more.
        token_get_all($minified, TOKEN_PARSE);

        $file = (string) tempnam(sys_get_temp_dir(), 'minified');
        file_put_contents($file, $minified);
        try {
            foreach ($this->pages() as $name => [$settings, $stored]) {
                $expected = $this->render($template, $settings, $stored);
                $calls = $this->registeredScripts;
                $made = $this->render($template, $settings, $stored, $file);

                self::assertSame($calls, $this->registeredScripts, $name);
                self::assertSame($this->codeIn($expected), $this->codeIn($made), "{$name}: the script");
                self::assertSame(
                    $this->elementsOf($this->page($expected)),
                    $this->elementsOf($this->page($made)),
                    "{$name}: the fields"
                );
            }
        } finally {
            unlink($file);
        }
    }

    /** The section of the order page has no script, and a comment that the minifier takes out. */
    public function testTheMinifiedOrderPageIsTheSame(): void
    {
        $written = (string) file_get_contents(self::pathOf('order'));
        $minified = $this->minified($written);
        self::assertStringContainsString("\n// ", $written);
        self::assertStringNotContainsString("\n// ", $minified, 'the minifier did its work');
        token_get_all($minified, TOKEN_PARSE);

        $file = (string) tempnam(sys_get_temp_dir(), 'minified');
        file_put_contents($file, $minified);
        try {
            foreach ([['door', "Ring  twice: // \"please\" <b>\n\nThen wait."], [null, 'Ring.'], [null, null]] as $stored) {
                $labels = ['Delivery preference', 'Order instructions'];
                self::assertSame(
                    $this->elementsOf($this->page($this->renderOrder($stored))),
                    $this->elementsOf($this->page($this->renderOrder($stored, $labels, $file)))
                );
            }
        } finally {
            unlink($file);
        }
    }

    /** The tests above can fail: PHP needs the line breaks of a nowdoc, and the minifier takes them. */
    public function testATemplateWithANowdocCannotBeMinified(): void
    {
        $template = "<?php\n\$text = <<<'end'\nRing twice.\nend;\n?>\n<p><?= \$text ?></p>\n";
        token_get_all($template, TOKEN_PARSE);

        $this->expectException(ParseError::class);
        token_get_all($this->minified($template), TOKEN_PARSE);
    }

    /** @return array<string, array{array<string, mixed>, array{string, string}}> settings, and what the cart has */
    private function pages(): array
    {
        return [
            'empty' => [[], ['', '']],
            'filled in' => [[], ['door', "\n Ring  twice: https://example.com // \"please\" <b>\n\n"]],
            'required' => [['isDropdownRequired' => true, 'isTextRequired' => true], ['neighbour', 'Ring.']],
            'only the dropdown' => [['isTextEnabled' => false], ['door', '']],
            'only the text, without a limit' => [['isDropdownEnabled' => false, 'getCharLimit' => 0], ['', 'Ring.']],
            'longer than the limit' => [['getCharLimit' => 5], ['', 'Ring twice.']],
            'switched off' => [['isEnabled' => false], ['', '']],
        ];
    }

    /** The lines of the page's script, without those that are empty or only a comment. */
    private function codeIn(string $html): array
    {
        preg_match_all('#<script>(.*?)</script>#s', $html, $scripts);
        $lines = array_map('trim', explode("\n", implode("\n", $scripts[1])));

        return array_values(
            array_filter($lines, static fn (string $line): bool => $line !== '' && !str_starts_with($line, '//'))
        );
    }

    /**
     * Every element but the script, with its attributes and, where a shopper reads it, its text. White space in a text
     * field counts, and elsewhere it is one space.
     *
     * @return array<int, array{string, array<string, string>, string}>
     */
    private function elementsOf(DOMXPath $page): array
    {
        $elements = [];
        foreach ($page->query('//body//*[not(self::script)]') as $element) {
            $attributes = [];
            foreach ($element->attributes as $attribute) {
                $attributes[$attribute->nodeName] = $attribute->nodeValue;
            }
            $text = match ($element->nodeName) {
                'textarea' => $element->textContent,
                'h2', 'h3', 'dt', 'dd', 'label', 'option', 'span' => trim((string) preg_replace('/\s+/', ' ', $element->textContent)),
                default => '',
            };
            $elements[] = [$element->nodeName, $attributes, $text];
        }

        return $elements;
    }
}
