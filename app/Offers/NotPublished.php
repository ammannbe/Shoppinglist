<?php

namespace App\Offers;

/**
 * The shop has not published the offers of the week yet (e.g. the flyer PDF answers 404): nothing
 * to import, not a failure. The next scheduled run tries again; no retry within the run.
 */
class NotPublished extends FetchFailed {}
