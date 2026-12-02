-- Admins can change the times of any shift. The first time a shift is changed, its
-- original times are kept (orig_*), so everyone can see what it said before.
alter table punches
  add column if not exists edited_by text,
  add column if not exists edited_at timestamptz,
  add column if not exists orig_clock_in timestamptz,
  add column if not exists orig_clock_out timestamptz;
