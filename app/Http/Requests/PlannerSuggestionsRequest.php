<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class PlannerSuggestionsRequest extends FormRequest
{
    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            ...self::offersAndPantry(),
            'servings' => ['required', 'integer', 'min:1', 'max:20'],
            'count' => ['required', 'integer', 'min:1', 'max:10'],
            'ideas' => ['required', 'boolean'],
            'wishes' => ['nullable', 'string', 'max:500'],
            // n-th consecutive search of the shown results: the n-th window of the user's offers
            // (OfferSelection::page, past the last one it starts at the top). Missing (older clients): 0.
            'offers_page' => ['sometimes', 'integer', 'min:0', 'max:10000'],
            // "Suggest more": recipes already shown, not suggested again.
            'exclude' => ['sometimes', 'array'],
            'exclude.recipe_ids' => ['sometimes', 'array', 'max:100'],
            'exclude.recipe_ids.*' => ['integer'],
            'exclude.names' => ['sometimes', 'array', 'max:100'],
            'exclude.names.*' => ['string', 'max:255'],
            // Rejected by the user in this planner run: never suggested again, the AI is told so.
            'rejected' => ['sometimes', 'array'],
            'rejected.recipe_ids' => ['sometimes', 'array', 'max:100'],
            'rejected.recipe_ids.*' => ['integer'],
            'rejected.names' => ['sometimes', 'array', 'max:100'],
            'rejected.names.*' => ['string', 'max:255'],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function offersAndPantry(): array
    {
        return [
            // Absent (new clients): the server resolves the user's offers (App\Offers\OfferSelection) unless
            // `use_offers` is false. Sent (cached old clients): used as they are, like before.
            'offers' => ['sometimes', 'array', 'max:300'],
            'use_offers' => ['sometimes', 'boolean'],
            'offers.*.name' => ['required', 'string', 'max:255'],
            'offers.*.brand' => ['nullable', 'string', 'max:255'],
            'offers.*.price' => ['nullable', 'numeric'],
            'offers.*.regular_price' => ['nullable', 'numeric'],
            'offers.*.discount' => ['nullable', 'string', 'max:100'],
            'offers.*.valid_from' => ['nullable', 'string', 'max:20'],
            'offers.*.valid_until' => ['nullable', 'string', 'max:20'],
            'offers.*.store' => ['nullable', 'string', 'max:255'],
            'pantry' => ['present', 'array', 'max:200'],
            'pantry.*.name' => ['required', 'string', 'max:255'],
            'pantry.*.amount' => ['nullable', 'string', 'max:50'],
        ];
    }
}
