ALTER TABLE trip_items
    DROP CONSTRAINT IF EXISTS chk_trip_items_checkout_day;

ALTER TABLE trip_items
    ADD CONSTRAINT chk_trip_items_checkout_day
    CHECK (checkout_day_id IS NULL OR (category IN ('stay', 'transport') AND day_id IS NOT NULL));
