# Shoppinglist: weekly menu ("Wochenmenü") and pantry split, concept

Status: draft v3 (2026-12-12), for review. Phase 1 (Vorrat area, option A) is implemented on `feature/pantry-area`, the rest is not. Based on `AGENTS.md` (sections "Week planner",
"Pantry lists", "Households", "Sync architecture"); code details marked *(verify)* were not read yet.

Naming (2026-12-13): the weekly menu became the recipe week plan of the tab «Menüplan» (formerly «Rezepte», route
`#/recipes`), see `AGENTS.md` «Recipe week plan»; the tab names below are the ones of this draft.

## 1. Goal

A weekly menu (the calendar week Monday–Sunday): per day pick what to cook for breakfast, lunch and dinner. It is a first-level part of the
app (not a wizard step), is shared per household, works offline, and feeds the AI assistant and the shopping list.
In the same step the pantry ("Vorrat") is separated cleanly from the shopping lists.

## 2. Decisions (Benjamin, 2026-12-12)

| # | Topic | Decision |
|---|---|---|
| 1 | Window | The calendar week Monday–Sunday, browsable by whole weeks (implemented; first planned as rolling 7 days) |
| 2 | Persons | Default = number of members of the household, fallback 1; editable per slot |
| 3 | Meals | Labels «zMorge», «zMittag», «zNacht» (plain texts, no icons required) |
| 4 | Breakfast | No AI suggestions; free text or own recipes |
| 5 | Leftovers / batch cooking | Yes: a slot can be «Reste von …» (one dish covers several slots) |
| 6 | Sharing | Per household (like shopping lists); personal plan if no household |
| 7 | Without AI | Usable without the AI feature (own recipes + free text); AI only for suggestions |
| 8 | Relation to planner | Coupled but decoupled in the UI: own first-level area; the AI planner becomes an assistant that fills open slots |
| 9 | Offline | Reading and editing the menu works offline (RxDB, synced) |
| 10 | Pantry | Cleanly separated from the shopping lists (own area, own code; storage see section 8) |
| 11 | Scope | Menus work like shopping lists: several menus per user, each shareable (e-mail, households) with the list machinery, a switcher, default = the one chosen last; one is created on first use |
| 12 | Order | Pantry and view restructure first, then the menu |

## 3. Findings in the current code

- Planner = 4-step wizard (`#/planner/offers` → `pantry` → `recipes` → `list`), gated by `stepAllowed`, shown only with
  the AI feature (`/me` `assistant`). Tabs "Shopping lists / Week planner / Recipes" exist only then.
- Planned recipes (`planned_recipes`) are per user, server only (no RxDB), no date, no sharing. Planner state
  (`planner_states`) is one JSON row per user.
- Pantry = `shopping_lists.kind = 'pantry'`; it lives in the lists overview as a tab and every item row has `inPantry`
  special cases (check = used up, no shops, no recipe links, "Restock"). The planner's pantry step reads/writes these
  lists. This is the mix to remove.
- Households exist (local or mirrored from the AccountManager). Lists are shared with them through
  `shopping_list_household` + sync rows `shopping_list_user` that `ShoppingList::syncHouseholdAccess()` maintains after
  every share or membership change, so removed members get a deleted document (*verify in code*).
- Offline data = RxDB collections (`stores`, `items`, `lists`, `products`; `REPLICATION_RUNS` in `resources/js/db/index.js`),
  conflicts by `version`, server state wins.

Consequence: the menu cannot reuse `planned_recipes` (server only, personal). It needs its own synced collections with
the list-style household access.

## 4. Target structure

First-level tabs, always visible (independent of the AI feature):

```
[ Listen ] [ Vorrat ] [ Menü ] [ Rezepte ]
```

- **Listen**: shopping lists only (the Einkaufslisten/Vorrat tab switch disappears).
- **Vorrat**: own area, see section 8.
- **Menü**: the week Monday–Sunday (this concept).
- **Rezepte**: today's planned/used recipe history (unchanged at first; may merge into Menü later).
- **Aktionen** (`#/offers`) stays a page, reachable from Listen and from the assistant.
- AI planner wizard goes away: its functions become the assistant inside Menü (section 7).

## 5. Scribbles

Menü (main page):

```
┌────────────────────────────────────────┐
│ Wochenmenü          [ Haushalt Ammann ▾]│   ← "Nur ich" / households
│ ‹   Fr 12.12. – Do 18.12.      Heute  › │
├────────────────────────────────────────┤
│ Heute · Fr 12.                         │
│  zMorge   Müesli                       │
│  zMittag  ＋                           │
│  zNacht   🍲 Kürbissuppe Maison  4 P.  │
│ Sa 13.                                 │
│  zMorge   ＋                           │
│  zMittag  ↩ Reste von Fr zNacht        │
│  zNacht   ＋  ·  Auswärts              │
│ So 14.   …                             │
├────────────────────────────────────────┤
│ [Plätze wählen]  [✨ Vorschläge]       │
│ [Einkaufsliste für 3 Rezepte bauen]    │
└────────────────────────────────────────┘
```

Tap on a slot (bottom sheet):

```
┌────────────────────────────────────────┐
│ Sa 13. · zNacht         👥  [−] 3 [+]  │
│  ○ Rezept (aus Rezeptliste / suchen)   │
│  ○ Freitext (z. B. «Müesli»)           │
│  ○ Auswärts / nicht kochen             │
│  ○ Reste von …                         │
│  ○ ✨ Vorschlag (online, KI)           │
│                         [Leeren] [OK]  │
└────────────────────────────────────────┘
```

"Plätze wählen" (marks which meals are wanted, so the assistant knows what is open):

```
 Fr 12.   (zMorge)  (zMittag)  (●zNacht)  👥 3
 Sa 13.   (zMorge)  (●zMittag) (●zNacht)  👥 3
 Schnell: [alle zNacht] [Mo–Fr zMittag] [nichts]
```

Assistant (one page, no gating, replaces wizard steps 1–3):

```
 Assistent
 ▸ Ziel      offene Plätze: Sa zMittag, Sa zNacht, So zNacht  [alle ✓]
 ▸ Aktionen  12 gewählt (Coop, Migros) [ändern]
 ▸ Vorrat    8 offene Einträge werden berücksichtigt
 ▸ Wünsche   [ vegetarisch, schnell … ]
 [Vorschläge holen]
 → Vorschlag je Platz:  [Plan] [Ablehnen] [Tauschen]
```

## 6. Data model and sync

New server tables and RxDB collections (schema version 0), modelled on lists:

- `meal_plans`: `id` uuid, `name`, owner, `default_persons` nullable (override of the persons default), timestamps. Like
  shopping lists: several per user, shared by e-mail or with households (`meal_plan_household`), personal `position`,
  the last chosen one is the default (device only, `shoppinglist.menu-plan`). A first menu is created on first use.
- `meal_plan_user`: sync rows like `shopping_list_user`, maintained by `MealPlan::syncHouseholdAccess()` after every
  membership change of the household (`addMember`/`removeMember`/`deleteWithShares`, incl. the AccountManager mirror), so
  added members receive and removed members lose the documents with the next pull.
- `meal_slots`: `id` uuid, `meal_plan_id`, `date` (local date `Y-m-d`, no time zone), `meal` (`breakfast|lunch|dinner`),
  `persons` nullable (null = plan default), `kind` (`open|recipe|text|out|leftover`), `title` (snapshot name or free text),
  `leftover_of` (slot id), `recipe` JSON snapshot, `note`, `shopped_at`, `version`, `updated_at` (ms), deleted flag.
  Unique `(meal_plan_id, date, meal)`.
- `recipe` snapshot: `source` (recipes|idea|custom), `recipe_id`, `url`, `base_servings`, `servings_kind`,
  `portions_per_batch`, `ingredients` (at base servings), `instructions`. Size capped (push validation). Scaled linearly
  on the device (same math as `servings.js`), so details are readable offline and by every household member.
- `MealPlanResource` / `MealSlotResource` in `app/Sync` (pull by checkpoint `updated_at` + id, push with `version`
  conflict, server wins), routes under `/sync/{collection}/…`, `REPLICATION_RUNS` entries.
- `meal-slots:prune` (daily): drop slots older than 30 days.
- Persons default: members of the household the menu is shared with (several: the largest; mirrored pending members do
  not count), fallback 1; `default_persons` overrides it per plan.
- Editing: all household members (like list members). *(open point 2)*

Personal planner state (`planner_states`: offers selection, suggestions, rejected) stays per user and is not shared;
only the results (slots) are shared.

## 7. Assistant and shopping list

- Assistant page `#/menu/assistant` replaces `#/planner/*`. `stepAllowed`, step trail and wizard history entries go;
  `migrateState` drops the pantry/list parts of `planner_states`. Suggestions are requested for the open slots
  (count and persons come from the slots); "Plan" writes the suggestion into the slot with a recipe snapshot. Needs a
  connection and the AI feature, nothing else in Menü does.
- Suggestion per meal type: breakfast none; lunch and dinner like today (own recipes by offers/pantry/season, AI ideas).
  RecipeManager has no breakfast/meal category, so no filtering by meal type in the first version.
- Servings: slot persons = wanted servings; the servings check of own recipes (`servings-check.js`, batch units with
  `portions_per_batch`) stays and runs when a recipe is put into a slot.
- Shopping list from the menu: button builds the list from slots with a recipe and `shopped_at` null (default: whole
  window), adds to a chosen shopping list and sets `shopped_at` (replaces `planned`/`used_at` for this flow). With the AI
  feature the existing list building (`POST /planner/list`, generic names) can be reused; without it a deterministic
  merge by name + unit on the device (existing `plannedMerges`/`mergedAmount` helpers, offline capable). Items already
  in the Vorrat are marked, not removed.
- `planned_recipes` remains as the personal pool/history ("Rezepte" tab); a slot may reference one, but the snapshot is
  authoritative. Household members who are not the owner never need access to the row.

## 8. Pantry split (phase 1)

Checked in code (2026-12-12): the pantry is a shopping list with `kind = 'pantry'`; `app.js` has ~30 and `planner.js` ~50
pantry references (`inPantry`, `listKind`, `restockTarget`, planner step "At home"), the lists overview switches with
tabs, the planner picks a pantry list. Sharing by e-mail and by household, sync, photos, undo, sorting and offline all
come from the list machinery.

Two ways to separate:

- **A (recommended): separate the area and the code, keep the storage.** Own first-level page `#/pantry` showing the
  whole Vorrat; every pantry list is a place («Ort», e.g. Kühlschrank, Tiefkühler) shown as a section. Own view/partial
  and Alpine component (extracted from `app.js`), the Listen tab shows shopping lists only (no kind tabs, `listKind`
  gone), the planner reads all open Vorrat items directly (no list picking) and saves into a place (last used, else
  asked). `kind` stays an internal storage detail. No data migration; e-mail shares, household shares and offline keep
  working. New fields (expiry date, later) are optional fields on items.
- **B: new tables/collections** (`pantries`, `pantry_items`, scope per household). Cleanest model, but duplicates the item
  machinery (images, undo, sort, categories, edit dialog, sync resource) and needs a data migration including pantry
  lists shared by e-mail (which have no place in a household scope). Roughly two to three times the work of A for little
  visible gain. Can follow later on top of A if needed.

Open: is A enough for «sauber getrennt»? The `inPantry` branches then leave the shopping list code, but the storage
stays shared.

## 9. Phases

1. **Vorrat area + view restructure (A)**: tab bar `Listen | Vorrat | Planer | Rezepte` (the Vorrat tab always visible,
   Planer/Rezepte as today with the AI feature), `#/pantry` page and component, Listen without kind tabs, planner pantry
   step re-pointed to the whole Vorrat, back/navigation logic (`tab`, `showTabs`, `openTab`, `backLink`, `navAfter`)
   adapted and covered by tests, `PantryListTest` + `tests/js/pantry.test.js` extended.
2. **Menü**: `meal_plans`/`meal_slots` with sync, offline editing, persons default, scope rule, leftovers, free text, own
   recipes; tab «Menü» (always visible), usable without AI.
3. **Assistant**: wizard replaced by the assistant for open slots; shopping list from slots with `shopped_at`; planner
   state migration; tab «Planer» disappears.
4. **Extras**: expiry dates, ICS export, reminders, moving bought items to the Vorrat (stage 2 of the pantry), optional
   storage option B.

## 10. Tests and risks

- PHPUnit: sync pull/push, conflict, household access incl. membership changes and the `account-manager` driver, prune,
  persons default, snapshot size limit. JS (vitest): window/date helpers, persons default, merge, leftover resolution.
- Biggest risk: access rows and touches on membership changes (removed members must receive deletions); copy the proven
  list mechanism instead of inventing a new one.
- Second risk: removing the wizard and `inPantry` branches touches `planner.js`, `app.js` and item rows; keep each phase
  releasable and cover the old flows with tests before deleting them.
- Dates: store local dates as strings; "today" comes from the device time zone, so a household spanning time zones sees
  the same dates.

## 11. Open points

1. Pantry: is option A (separate area and code, shared storage) enough, or should it be option B (own tables)?
2. Planner during phase 1: keep the wizard as is (only its pantry step changes)? Default: yes.
3. Meal-plan edit rights: all household members (decided: yes).
4. Offline scope: overview and editing offline, recipe details from the snapshot, AI and recipe search online (decided: ok).
