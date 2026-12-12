# Shoppinglist: planner without wizard, plan

Status: draft v1 (2026-12-12), for review. Nothing is implemented. Follows `docs/meal-plan-concept.md` (the weekly menu
stays a later phase and plugs into the plan sheet of this redesign). Code facts below come from `AGENTS.md` and
`resources/views/partials/planner.blade.php`, `resources/js/planner.js`, `PlannerController`, `PlannerSuggestionsRequest`,
`ShopRegions` (read 2026-12-12).

## 1. Decisions (Benjamin, 2026-12-12)

| # | Topic | Decision |
|---|---|---|
| 1 | Step 2 «At home» | Removed. The Vorrat area is the source; by default everything in it is used |
| 2 | Step 3 «Recipes» | It becomes the planner page itself (the wizard disappears, static page) |
| 3 | Step 1 «Offers» | Offers are imported automatically and all active by default; managing them moves to the settings, the planner only links to them (link/button). Regional offers (Luzern) only for people of that region (nice to have) |
| 4 | Options | All visible at once, no collapsed menu; the user sets/overrides them; clearer wording than today |
| 5 | Own recipes | Merged with the options and the main button (search) instead of a separate collapsible block |
| 6 | Choosing a recipe | Goes straight onto a shopping list; optionally (later) into the weekly menu (day + zMorge/zMittag/zAbig) |

## 2. Today vs. target

Today: wizard `#/planner/offers → pantry → recipes → list`, gated (`stepAllowed`), offers ticked per offer, pantry
photos/list picking in step 2, a collapsed «Options» block, a separate «Add your own recipe» block, «Plan» only saves
(planned) and a separate step 4 builds the list with the AI.

Target: one page `#/planner`:

```
┌────────────────────────────────────────────┐
│ Planer                                     │
│ Berücksichtigen                            │
│  [✓ Aktionen 142]  [✓ Vorrat 8]   Saison ↗ │
│  Aktionen verwalten →  (Einstellungen)     │
│                                            │
│ Für wie viele Personen?   [ 4 ▾ ]          │
│ Wie viele Vorschläge?     [ 3 ▾ ]          │
│ Rezepte    (Nur meine) (Auch neue KI-Ideen)│
│ Wünsche  [vegetarisch][schnell][ohne Fisch]│
│          [ eigener Text …                ] │
│                                            │
│ Gericht oder Rezept (optional)             │
│ [ Spaghetti …                            ] │
│ [            Suchen                      ] │
├────────────────────────────────────────────┤
│ Vorschlag: Kürbissuppe Maison  Aktion·Saison│
│   [Details]  [Ablehnen]   [Auf Liste …]    │
└────────────────────────────────────────────┘
```

Plan sheet («Auf Liste …», replaces step 4):

```
┌────────────────────────────────────────────┐
│ Kürbissuppe Maison                         │
│ Portionen [− 4 +]   (Portionen-Check)      │
│ Zutaten (im Vorrat: nicht angehakt)        │
│  ☑ 500 g Kürbis  [M]  Aktion −30 %         │
│  ☐ Zwiebeln       (im Vorrat)              │
│  ☑ 6 dl Bouillon                           │
│ Liste  [ Wocheneinkauf ▾ ]   (zuletzt benutzt)│
│ [ Auf Liste setzen ]                       │
│ (später) Zum Wochenmenü: [Di ▾] [zAbig ▾]  │
└────────────────────────────────────────────┘
```

Behaviour of the search field + button («Suchen»): text empty = suggestions from offers, Vorrat and season as today;
text filled = search of the recipe app by name plus the row «Eigenes Gericht: <text>» (AI writes ingredients, as today).
So «own recipes» is no separate block any more.

## 3. Offers (step 1 → settings)

- Settings section «Aktionen»: per shop on/off (default all shops of the user's country on), region per shop (exists:
  `preferences.regions`), link to the offers page `#/offers` (browse, exclude single offers, read own material). The
  planner shows only a summary chip («Aktionen 142») and a link to it.
- Selection model flips from «ticked offers» (`offerIds`) to «everything valid and visible, minus exclusions»
  (`preferences.offers_off_shops`, `preferences.offers_excluded` ids). Expired offers drop out as today.
- Server reads the offers itself (`Offer::visibleTo` + shops + exclusions + country) instead of the client posting up to
  300 offers per request. `offers` in the request stays accepted for cached old clients (service worker!). A budget for
  the AI (about 150 offers: food only, highest discount first) keeps tokens in check; the recipe search still uses all
  offer foods.
- Regions: a regional shop without chosen region shows only national offers plus a hint «Region wählen» (today: all
  regions). Nice to have: ask for the postcode once and set the regions of all regional shops (Migros Luzern covers LU,
  NW, OW, SZ, UR, ZG).

## 4. Vorrat (step 2 → Vorrat area)

- Suggestions always use the open items of all places (toggle «Vorrat berücksichtigen», default on); the client sends
  them from RxDB like `pantryPayload()` today.
- Photo recognition of the pantry («Looking at the photos») moves to the Vorrat page as «Aus Foto erfassen» into a place;
  the planner no longer has a pantry state (`planner_states.pantry`, `selectedPantry`, `savePantry` flow removed).

## 5. Planner page and options (step 3)

- Options persist as defaults in `preferences.planner` (persons, count, source, wishes) and are visible at once;
  overriding changes the default («man setzt/überschreibt»). Wording: «Für wie viele Personen?» (was «Servings»),
  «Wie viele Vorschläge?» (was «Number of recipes»), segmented «Nur meine Rezepte | Auch neue KI-Ideen» (was the
  checkbox «Also new recipe ideas of the AI», only with a connected recipe app), wishes as chips + free text.
- Default for persons later: household size (like the menu); first version: last used.
- Remains: suggestions with details dialog, reject, «Suggest more», season calendar link, rejected list, servings check.
- Removed: step indicator, bottom Back/Next bar, `stepAllowed`, step trail, intro, favourite shops (selection is gone).
  `#/planner/<step>` routes redirect to `#/planner`; `planner_states` keeps only suggestions and rejected.

## 6. «Choose» → shopping list (step 4 → plan sheet)

- Button «Auf Liste …» on a suggestion/search result opens the plan sheet: persons, ingredients (not ticked when the
  name is in the Vorrat, `at_home`), list picker (default last used `shoppinglist.planner-list`, else «Wocheneinkauf»-style
  new list asked), merge hint with the existing `plannedMerges`/`mergedAmount`, then «Auf Liste setzen». One tap flow,
  no collecting phase.
- New endpoint `POST /planner/recipe-items` (no AI, fast): scaled ingredients of one recipe/idea/own dish (reuses
  `RecipeServings::load`, `dishDetails` for typed dishes), store badge and note from matching offers (`FoodNames`,
  same matching as `uses_offers`), `at_home` flag from the Vorrat names sent by the client. The AI list build
  (`POST /planner/list`, generic names, merging) is no longer needed per recipe.
- History: adding sets `used_at` at once (`planned` becomes obsolete); the Recipes tab shows «Auf einer Liste / früher».
  Items keep their recipe links.
- Hook for the weekly menu: the sheet gets «Zum Wochenmenü: Tag + zMorge/zMittag/zAbig» when the menu exists
  (`meal-plan-concept.md`), saving the slot with the recipe snapshot; shopping list and menu are independent choices.

## 7. Phases

1. **Offers server-side + settings**: `preferences` keys, `Offer` scope, `/planner/suggestions` without client offers,
   settings section «Aktionen», region rule, tests (`PlannerTest`, new offer selection tests). Old wizard keeps working.
2. **Static planner page**: options, search + main button, Vorrat automatic, results; remove steps 1, 2, 4 and the
   gating, redirect old routes, shrink `planner_states`, move pantry photo recognition to the Vorrat page.
3. **Plan sheet + `recipe-items`**: direct add to a list, `used_at` at once, Recipes tab wording; remove `POST /planner/list`
   after a compatibility period (cached old clients).
4. **Menu hook** (with the weekly menu phase).

## 8. Tests and risks

- PHPUnit: offer resolution (shops, regions, exclusions, expiry, country), request without `offers`, `recipe-items`
  (scaling, offers, `at_home`), history. Vitest: planner state migration, options defaults, plan sheet helpers.
  Browser check as for the Vorrat area (tunnel, offline reload).
- AI cost/latency: all offers by default; the budget and the server-side prefilter are the control. Suggestion quality
  must be compared before/after with the same offers.
- Loss of the AI list build (generic names, smart merging): accepted for speed; check the quality of names from AI ideas.
- Old clients: the service worker keeps old app shells; server endpoints stay backwards compatible for a while.
- Offers of other regions must not leak into suggestions (region rule above).

## 9. Open points

1. Search semantics: text = name search in the recipe app (+ own dish), empty = suggestions. OK?
2. Direct add without the AI (deterministic ingredients, offers matched by `FoodNames`): OK? (faster; names less polished)
3. Keep a «Gemerkt» state (planned but not on a list yet) or drop it (Recipes tab = history only)? Default: drop.
4. Regions: regional shop without chosen region → only national offers + hint (default), or all as today?
5. Pantry photo recognition moves to the Vorrat page: OK?
6. Exclude single offers (offers page) or only shops on/off? Default: both, exclusions rarely used.
7. Nice to have: postcode → region in one step. Wanted now or later?
