{{-- A row of «Aus «Vorgemerkt»» / «Aus dem Verlauf» in the Menüplan's add dialog (`row` = { entry, parts } of
     meal-plan-search.js `addCandidates`): the title with the matches of «Gericht oder Text» marked, one line, 44 px. --}}
<button type="button" class="block min-h-11 w-full truncate px-3 py-2.5 text-left hover:bg-stone-50" @click="addFrom(row.entry)"><template
    x-for="(part, index) in row.parts" :key="index"><span><mark x-show="part.match" class="rounded-sm bg-amber-100 text-inherit" x-text="part.text"></mark><span x-show="!part.match" x-text="part.text"></span></span></template></button>
