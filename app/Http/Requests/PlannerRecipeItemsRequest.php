<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * One recipe of the planner's plan sheet (POST /planner/recipe-items): an own recipe of the recipe
 * app, an AI idea with its ingredients or a typed dish, for `servings` persons. Same fields as a
 * saved recipe (StorePlannedRecipeRequest::recipe), plus the Vorrat names and the offers switch.
 */
class PlannerRecipeItemsRequest extends FormRequest
{
    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            ...StorePlannedRecipeRequest::recipe(),
            // Wanted servings (persons, units of a batch like "Blech", or a multiple of a yield like 92 Stück).
            'servings' => ['required', 'numeric', 'min:0.5', 'max:1000'],
            // Not needed for the items: ideas may come without their preparation.
            'instructions' => ['nullable', 'string', 'max:20000'],
            // Servings the sent ingredients are written for (ideas: the planner's persons when suggested).
            'ingredients_servings' => ['nullable', 'numeric', 'min:0.5', 'max:100'],
            // Names of the open items of the Vorrat (all places): ingredients among them are `at_home`.
            'pantry' => ['sometimes', 'array', 'max:500'],
            'pantry.*' => ['string', 'max:255'],
            // Offers of the user (App\Offers\OfferSelection) for store and note, default true.
            'use_offers' => ['sometimes', 'boolean'],
        ];
    }
}
