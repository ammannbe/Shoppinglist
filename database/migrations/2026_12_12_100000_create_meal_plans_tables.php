<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Shared recipe week plan («Rezepte-Wochenplan», docs/planner-redesign-plan.md section 10): plans work like
 * shopping lists (owner, shared by email and with households, sync rows per member with a personal
 * position), entries are the bookmarked, scheduled and done recipes or free texts of a plan.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('meal_plans', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
            $table->string('name');
            $table->unsignedInteger('version')->default(1);
            $table->timestamps(precision: 3);
            $table->softDeletes(precision: 3);
        });

        Schema::create('meal_plan_user', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('meal_plan_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            // Shared by email (or the owner); false: sync row of a member of a household the plan is shared with.
            $table->boolean('direct')->default(true);
            $table->double('position')->nullable();
            $table->timestamps(precision: 3);
            $table->softDeletes(precision: 3);

            $table->unique(['meal_plan_id', 'user_id']);
            $table->index(['user_id', 'updated_at']);
        });

        Schema::create('meal_plan_household', function (Blueprint $table) {
            $table->id();
            $table->foreignUuid('meal_plan_id')->constrained()->cascadeOnDelete();
            $table->foreignId('household_id')->constrained()->cascadeOnDelete();
            $table->timestamps();

            $table->unique(['meal_plan_id', 'household_id']);
        });

        Schema::create('meal_entries', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('meal_plan_id')->constrained()->cascadeOnDelete();
            $table->foreignId('creator_id')->nullable()->constrained('users')->nullOnDelete();
            // saved (vorgemerkt) | scheduled (day and meal) | done
            $table->string('state', 16)->default('saved');
            // Local date of the device (Y-m-d, no time zone) and breakfast|lunch|dinner, when scheduled.
            $table->string('date', 10)->nullable();
            $table->string('meal', 16)->nullable();
            $table->unsignedSmallInteger('persons')->nullable();
            // recipe | text
            $table->string('kind', 16)->default('recipe');
            $table->string('title');
            // Snapshot of the recipe (MealEntry::RECIPE_FIELDS), readable offline by every member.
            $table->json('recipe')->nullable();
            // recipe.key (planned_recipes id) for the access checks of item links.
            $table->string('recipe_key', 64)->nullable()->index();
            $table->timestamp('list_added_at', precision: 3)->nullable();
            $table->double('position')->nullable();
            $table->unsignedInteger('version')->default(1);
            $table->timestamps(precision: 3);
            $table->softDeletes(precision: 3);

            $table->index(['meal_plan_id', 'updated_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('meal_entries');
        Schema::dropIfExists('meal_plan_household');
        Schema::dropIfExists('meal_plan_user');
        Schema::dropIfExists('meal_plans');
    }
};
