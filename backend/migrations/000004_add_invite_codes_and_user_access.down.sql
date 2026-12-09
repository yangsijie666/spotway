SET lock_timeout = '3s';

DROP TABLE IF EXISTS invite_redemptions, invite_codes;

ALTER TABLE users
    DROP COLUMN IF EXISTS activated_at;

RESET lock_timeout;
