<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Artisan;

/**
 * The planned and used recipes become entries of the users' first recipe week plan
 * (meal-plans:migrate-planned, idempotent; planned_recipes stays).
 */
return new class extends Migration
{
    public function up(): void
    {
        Artisan::call('meal-plans:migrate-planned');
    }

    public function down(): void
    {
        // The entries stay (the tables are dropped by the previous migration's down).
    }
};
