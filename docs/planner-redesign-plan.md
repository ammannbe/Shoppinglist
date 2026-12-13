# Shoppinglist: planner without wizard, plan

Status: v2 (2026-12-12), decisions of Benjamin included, being implemented on `feature/planner-redesign`. Done: phase 1 (offers server-side + settings), the shared recipe week plan (section 10, see `AGENTS.md` «Recipe week plan») and the static planner page with the plan sheet (phases 2 and 3, see `AGENTS.md` «Week planner»; pantry photos on the Vorrat page). Open: removing `POST /planner/list` after the compatibility period for cached old clients (`/planner/offers` stays, the offers page reads offers with it). Follows `docs/meal-plan-concept.md` (the weekly menu
stays a later phase and plugs into the plan sheet of this redesign). Code facts below come from `AGENTS.md` and
`resources/views/partials/planner.blade.php`, `resources/js/planner.js`, `PlannerController`, `PlannerSuggestionsRequest`,
`ShopRegions` (read 2026-12-12).

## 0. Changes after the first review (Benjamin, 2026-12-13, «polish 2»)

The wireframes below show the first version. Changed since (current state in `AGENTS.md` «Week planner» and «Recipe
week plan»):

- Wishes: «vegan», «ohne Schweinefleisch» and «leicht» are gone (still accepted from cached clients).
- No link «Vorrat öffnen» on the planner; the chip «Vorrat» stays as toggle.
- «Nur meine Rezepte | Auch neue KI-Ideen» became the switch «Auch neue Ideen (KI)» (`ideas`).
- Servings check: only «Rezept gerechnet für [n] Portionen»; the wanted servings are the persons of the planner, the
  plan sheet (stepper) or the week plan entry (no «Du brauchst …»).
- Every dialog is vertically centered (base `.dialog`; the former `.dialog-centered` of the planner, the Menüplan and the Vorrat is gone).
- Results under a heading («Vorschläge», «Suchresultate»); below them «Suche löschen» and «Weitere suchen» (was «Weitere
  Rezepte vorschlagen» above). No «Ablehnen»; the details dialog has «Schliessen» next to «Einplanen» (formerly «Auf Liste …»).
- Offline the search buttons are greyed out; a tap shows «Dafür braucht es eine Internetverbindung.» above the button.
- The tab «Rezepte» is called «Menüplan» (route `#/recipes`); its «Hinzufügen» opens the planner (offline: the add
  dialog); no «Erledigt» in an entry. The tab bar renders from flags cached on the device until `/me` answers; it is a
  floating bar at the bottom (icon + label, hidden while the on-screen keyboard is open).
- Offers paging: the page counter advances only on suggestion searches; editing the search text, name searches, persons
  and the Vorrat chip keep it; «Suche löschen», the Aktionen chip, the wishes and the ideas switch reset it.
- Polish 8 (2026-12-13): «Auf Liste …» of the planner is «Einplanen» (the Menüplan's own «Auf Liste …» stays). The plan sheet
  has two checkboxes instead of «Nur vormerken»/«Nur einplanen»/«Auf Liste setzen»: «Zutaten auf eine Einkaufsliste»
  (default on) and «Im Menüplan eintragen» (default off, «Wann?» = «Vormerken (ohne Tag)» or a day, then the meal;
  both «Bitte wählen» until chosen, no box around them); footer «Abbrechen» + «Speichern». Outcomes: list + day →
  scheduled + on a list, list only → done, day only → scheduled, «Vormerken» only → saved, list + «Vormerken» → saved +
  on a list. Wishes are a tag input (Enter or a comma makes a tag, ✕ and Backspace remove; still `wishes` +
  `wish_text`). With results shown the chips and the options are behind one summary row in the popup
  «Planer-Einstellungen» (decision 4 «all visible» now applies while no results are shown). Every dialog footer is
  one row: secondary left, primary right, equal width and height.

## 1. Decisions (Benjamin, 2026-12-12)

| # | Topic | Decision |
|---|---|---|
| 1 | Step 2 «At home» | Removed. The Vorrat area is the source; by default everything in it is used |
| 2 | Step 3 «Recipes» | It becomes the planner page itself (the wizard disappears, static page) |
| 3 | Step 1 «Offers» | Offers are imported automatically and all active by default; managing them moves to the settings, the planner only links to them (link/button). Regional offers (Luzern) only for people of that region (nice to have) |
| 4 | Options | All visible at once, no collapsed menu; the user sets/overrides them; clearer wording than today |
| 5 | Own recipes | Merged with the options and the main button (search) instead of a separate collapsible block |
| 6 | Choosing a recipe | Goes straight onto a shopping list; optionally into the recipe week plan (day + zMorge/zMittag/zNacht) |
| 7 | «Geplant/Gemerkt» | Stays. It is coupled with the recipe week plan («Rezepte-Wochenplan»): an entry is either bookmarked (vorgemerkt), assigned to a day, or in the history (Verlauf). Stored per household/share (section 10) |
| 8 | Offer settings | Exclusions of single offers are possible; all offer settings are per user |
| 9 | Remaining open points | Defaults of section 9 apply (search semantics, no AI for direct add, region rule «national only + hint», pantry photo to the Vorrat page, postcode later) |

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
│  Aktionen für den Planer →  Alle ansehen → │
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
│ (später) Zum Wochenmenü: [Di ▾] [zNacht ▾]  │
└────────────────────────────────────────────┘
```

Behaviour of the search field + button («Suchen»): text empty = suggestions from offers, Vorrat and season as today;
text filled = search of the recipe app by name plus the row «Eigenes Gericht: <text>» (AI writes ingredients, as today).
So «own recipes» is no separate block any more.

## 3. Offers (step 1 → settings)

- Settings sub page «Aktionen für den Planer» (`#/offer-settings`, first a section of the settings, formerly «Aktionen»): per shop on/off (default all shops of the user's country on), region per shop (exists:
  `preferences.regions`), link to the offers page `#/offers` (browse, exclude single offers, read own material). The
  planner shows only a summary chip («Aktionen 142») and the links «Aktionen für den Planer» and «Alle ansehen» (`#/offers`).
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
- Photo recognition of the pantry («Looking at the photos») moves to the Vorrat page as «Aus Foto erfassen» into a place
  (a camera icon next to «+» of every place's quick entry, saving into that place);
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
- History: adding sets `used_at` at once (`planned` becomes obsolete); the Menüplan tab shows «Auf einer Liste / früher».
  Items keep their recipe links.
- The sheet also offers «Tag + zMorge/zMittag/zNacht» (recipe week plan, section 10) and «Nur vormerken»; shopping list and
  plan are independent choices.

## 7. Phases

1. **Offers server-side + settings**: `preferences` keys, `Offer` scope, `/planner/suggestions` without client offers,
   settings section «Aktionen», region rule, tests (`PlannerTest`, new offer selection tests). Old wizard keeps working.
2. **Static planner page**: options, search + main button, Vorrat automatic, results; remove steps 1, 2, 4 and the
   gating, redirect old routes, shrink `planner_states`, move pantry photo recognition to the Vorrat page.
3. **Plan sheet + `recipe-items`**: direct add to a list, `used_at` at once, Menüplan tab wording; remove `POST /planner/list`
   after a compatibility period (cached old clients).
4. **Shared recipe week plan** (section 10) is built before the planner page, because the plan sheet and the Menüplan tab depend on it. Order: 1, then 4, then 2 and 3.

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
3. Keep a «Gemerkt» state (planned but not on a list yet) or drop it (Menüplan tab = history only)? Default: drop.
4. Regions: regional shop without chosen region → only national offers + hint (default), or all as today?
5. Pantry photo recognition moves to the Vorrat page: OK?
6. Exclude single offers (offers page) or only shops on/off? Default: both, exclusions rarely used.
7. Nice to have: postcode → region in one step. Wanted now or later?

## 10. Recipe week plan (Rezepte-Wochenplan), shared per household/share

Merges the weekly menu of `meal-plan-concept.md` with the planned recipes: the Menüplan tab becomes the week plan.

- **Container:** `meal_plans` work like shopping lists: owner, shared by e-mail and with households (same access/sync-row
  mechanism as `shopping_list_user`/`shopping_list_household`), personal `position`, switcher, default = last chosen
  (device only `shoppinglist.menu-plan`); a first plan «Wochenplan» is created on first use.
- **Entries:** `meal_entries` (RxDB collection `mealentries`, offline, synced, shared with all members of the plan):
  `meal_plan_id`, `state` (`saved` = vorgemerkt | `scheduled` = Tag zugewiesen | `done`), `date` + `meal`
  (`breakfast|lunch|dinner`, labels «zMorge», «zMittag», «zNacht») only when scheduled, `persons`, `kind`
  (`recipe|text`; `out|leftover` later), `title`, recipe snapshot JSON (source, recipe_id, url, servings base data,
  ingredients, instructions, offers/season hints), `list_added_at`, creator, sync fields.
- **History (Verlauf):** `state = done` or scheduled with a date in the past (derived, no write).
- **Transitions:** plan sheet («Einplanen», «Speichern») with the list and a day → `scheduled` (+ `list_added_at`), the list
  only → `done`, a day only → `scheduled`, «Vormerken» → `saved` (with the list + `list_added_at`); in the Menüplan tab a saved entry can be put on a list, assigned a day, or removed; a
  scheduled one can be moved, put on a list or marked done.
- **Persons default:** household size when the plan is shared with a household (several: the largest), else last used.
- **Migration:** per user, `planned_recipes` with `planned = true` → `saved` entries and the used ones → `done` entries in
  the user's first plan (up to the existing limit). `planned_recipes` stays the server-side store for AI ideas and the
  hand-off to the recipe app (`draft_url`); list items keep their recipe links (`recipes[].key`), the recipe dialog
  resolves a key from the shared entries first and falls back to `planned_recipes`.
- **Menüplan tab:** groups «Vorgemerkt», «Diese Woche» (the calendar week Monday–Sunday, one card per day with zMorge/zMittag/zNacht side by side; history = done or scheduled before this Monday) and «Verlauf»;
  plan switcher on top; sharing dialog like lists. The switcher (select + «…») became the shared `<x-view-switcher>`, also
  used by the lists tab («Alle Listen» or one list) and the Vorrat («Alle Orte» or one place), see `AGENTS.md` «Navigation».
  «Alle Listen» and «Alle Orte» show the items of every list/place in groups like the Menüplan (`<x-list-sections>`); their
  «…» has only «Listen verwalten» / «Orte verwalten» (own pages `#/lists/manage`, `#/pantry/manage`), and «Neue Liste …»,
  «Neuer Ort …» and «Neuer Menüplan …» open the same name popup (`<x-name-dialog>`).
