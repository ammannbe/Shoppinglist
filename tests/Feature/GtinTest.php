<?php

namespace Tests\Feature;

use App\Support\Gtin;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * GTIN helpers (App\Support\Gtin) with the fixtures shared with tests/js/barcodes.test.js.
 */
class GtinTest extends TestCase
{
    /**
     * @return array<string, mixed>
     */
    private static function fixtures(): array
    {
        return json_decode((string) file_get_contents(__DIR__.'/../Fixtures/barcodes.json'), true, flags: JSON_THROW_ON_ERROR);
    }

    private static function input(array $case): string
    {
        return isset($case['repeat']) ? str_repeat($case['input'], $case['repeat']).($case['suffix'] ?? '') : $case['input'];
    }

    /**
     * @return iterable<string, array{0: array<string, mixed>}>
     */
    public static function validCodes(): iterable
    {
        foreach (self::fixtures()['valid'] as $index => $case) {
            yield "{$index} {$case['input']} ".($case['format'] ?? 'typed') => [$case];
        }
    }

    /**
     * @return iterable<string, array{0: array<string, mixed>}>
     */
    public static function invalidCodes(): iterable
    {
        foreach (self::fixtures()['invalid'] as $index => $case) {
            yield "{$index} {$case['input']}" => [$case];
        }
    }

    public function test_check_digits(): void
    {
        foreach (self::fixtures()['check_digits'] as $case) {
            $this->assertSame($case['digit'], Gtin::checkDigit($case['body']), $case['body']);
            $this->assertTrue(Gtin::isValid($case['body'].$case['digit']));
            $this->assertFalse(Gtin::isValid($case['body'].(($case['digit'] + 1) % 10)));
        }
    }

    #[DataProvider('validCodes')]
    public function test_valid_codes_are_normalised(array $case): void
    {
        $code = Gtin::normalize(self::input($case), $case['format']);

        $this->assertSame([
            'kind' => $case['kind'], 'code' => $case['code'], 'format' => $case['stored_format'] ?? $case['format'],
            ...(isset($case['alt_codes']) ? ['alt_codes' => $case['alt_codes']] : []), ...(! empty($case['ambiguous']) ? ['ambiguous' => true] : []),
        ], $code);
        $this->assertSame($case['display'], $case['kind'] === 'gtin' ? Gtin::display($code['code'], $code['format']) : $code['code']);
        $this->assertSame($case['in_store'], Gtin::isInStoreCode($code));
        if (empty($case['ambiguous'])) {
            $this->assertSame($case['in_store'], Gtin::isInStore($code['code']));
        }
        $this->assertSame([$case['code'], ...($case['alt_codes'] ?? [])], Gtin::readings($code));
        $this->assertSame($case['kind'] === 'gtin', Gtin::isGtin14($code['code']));
    }

    #[DataProvider('invalidCodes')]
    public function test_invalid_codes_are_refused(array $case): void
    {
        $this->assertNull(Gtin::normalize(self::input($case), $case['format']));
    }

    public function test_upc_e_expansion(): void
    {
        $this->assertSame('042100005264', Gtin::expandUpcE('04252614'));
        $this->assertNull(Gtin::expandUpcE('24252614'));
        $this->assertNull(Gtin::expandUpcE('0425261'));
    }
}
