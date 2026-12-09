UPDATE trip_items
SET checkout_day_id = NULL
WHERE category = 'transport' AND checkout_day_id IS NOT NULL;

ALTER TABLE trip_items
    DROP CONSTRAINT IF EXISTS chk_trip_items_checkout_day;

ALTER TABLE trip_items
    ADD CONSTRAINT chk_trip_items_checkout_day
    CHECK (checkout_day_id IS NULL OR (category = 'stay' AND day_id IS NOT NULL));
