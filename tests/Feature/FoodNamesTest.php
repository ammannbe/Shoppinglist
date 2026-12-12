<?php

namespace Tests\Feature;

use App\Support\FoodNames;
use Tests\TestCase;

class FoodNamesTest extends TestCase
{
    public function test_products_are_matched_with_ingredient_names(): void
    {
        $offers = ['Rindshackfleisch', 'Bio-Kartoffeln 1 kg', 'Tomaten', 'Rüebli', 'Kaffee', 'Eierbrei'];

        $this->assertSame(
            ['Rindshackfleisch', 'Bio-Kartoffeln 1 kg', 'Tomaten', 'Rüebli'],
            FoodNames::used(['Hackfleisch', 'Kartoffel', 'Cherrytomaten', 'Rüebli (in Stücken)', 'Ei', 'Salz'], $offers),
        );
        // The main word counts: "Rote Linsen" is not "Rote Zwiebeln".
        $this->assertSame(['Linsen'], FoodNames::used(['Rote Linsen'], ['Linsen', 'Rote Zwiebeln']));
        $this->assertSame([], FoodNames::used([], $offers));
    }

    public function test_a_longer_word_starting_with_the_ingredient_is_another_food(): void
    {
        // Plural and inflection still match, another word starting with it not.
        $this->assertSame(['Zwiebeln rot', 'Tomate'], FoodNames::used(['Zwiebel', 'Tomaten'], ['Zwiebeln rot', 'Tomate']));
        $this->assertSame([], FoodNames::used(['Butter'], ['IP-SUISSE Butternusskürbis']));
        $this->assertSame([], FoodNames::used(['Reis'], ['Reisessig']));
        // The plan sheet: the first matching product of an ingredient.
        $this->assertSame(1, FoodNames::firstMatch('Butter', ['Butternusskürbis', 'Vorzugsbutter']));
        $this->assertNull(FoodNames::firstMatch('Salz', ['Zucker']));
        $this->assertNull(FoodNames::firstMatch('  ', ['Zucker']));
    }
}
