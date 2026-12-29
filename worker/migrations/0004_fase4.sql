-- Fase 4: afbouwen bij winkels die blijven weigeren, meldingen (web push).

ALTER TABLE offers ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;   -- mislukte checks op rij

CREATE TABLE push_subs (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (id),
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX push_subs_user ON push_subs (user_id);

-- Een melding wordt hier klaargezet door de check en later verstuurd (stille uren, CPU per aanroep).
CREATE TABLE alerts (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users (id),
  product_id   INTEGER,             -- leeg bij kind = bewaking
  kind         TEXT NOT NULL,       -- daling, doel, bewaking
  price_cents  INTEGER,
  was_cents    INTEGER,
  shop         TEXT,
  created_at   TEXT NOT NULL,
  done_at      TEXT,                -- leeg = nog te versturen
  outcome      TEXT                 -- verstuurd, vervallen, geen_apparaat, mislukt
);
CREATE INDEX alerts_open ON alerts (done_at, id);
CREATE INDEX alerts_user ON alerts (user_id, product_id, created_at);
