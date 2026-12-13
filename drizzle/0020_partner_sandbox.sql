-- Keep test data out of owner login, billing, digests and live feedback queries.
CREATE SCHEMA pulse_test;
REVOKE ALL ON SCHEMA pulse_test FROM PUBLIC;
CREATE TABLE pulse_test.partners (LIKE public.partners INCLUDING ALL);
CREATE TABLE pulse_test.partner_api_keys (LIKE public.partner_api_keys INCLUDING ALL);
CREATE TABLE pulse_test.partner_credits (LIKE public.partner_credits INCLUDING ALL);
CREATE TABLE pulse_test.partner_pulse_usage (LIKE public.partner_pulse_usage INCLUDING ALL);
CREATE TABLE pulse_test.users (LIKE public.users INCLUDING ALL);
CREATE TABLE pulse_test.spots (LIKE public.spots INCLUDING ALL);
CREATE TABLE pulse_test.feedback (LIKE public.feedback INCLUDING ALL);
CREATE TABLE pulse_test.webhook_endpoints (LIKE public.webhook_endpoints INCLUDING ALL);
CREATE TABLE pulse_test.webhook_deliveries (LIKE public.webhook_deliveries INCLUDING ALL);
-- LIKE copies indexes but not foreign keys. Reset deletes only this workspace.
ALTER TABLE pulse_test.partner_api_keys ADD FOREIGN KEY (partner_id) REFERENCES pulse_test.partners ON DELETE CASCADE;
ALTER TABLE pulse_test.partner_credits ADD FOREIGN KEY (partner_id) REFERENCES pulse_test.partners ON DELETE CASCADE;
ALTER TABLE pulse_test.partner_pulse_usage ADD FOREIGN KEY (partner_id) REFERENCES pulse_test.partners ON DELETE CASCADE;
ALTER TABLE pulse_test.users ADD FOREIGN KEY (partner_id) REFERENCES pulse_test.partners ON DELETE CASCADE;
ALTER TABLE pulse_test.spots ADD FOREIGN KEY (user_id) REFERENCES pulse_test.users ON DELETE CASCADE;
ALTER TABLE pulse_test.feedback ADD FOREIGN KEY (user_id) REFERENCES pulse_test.users ON DELETE CASCADE;
ALTER TABLE pulse_test.webhook_endpoints ADD FOREIGN KEY (partner_id) REFERENCES pulse_test.partners ON DELETE CASCADE;
ALTER TABLE pulse_test.webhook_deliveries ADD FOREIGN KEY (endpoint_id) REFERENCES pulse_test.webhook_endpoints ON DELETE CASCADE;
CREATE TABLE pulse_test.previews (
  token uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  spot_id uuid NOT NULL REFERENCES pulse_test.spots ON DELETE CASCADE
);
CREATE TABLE pulse_test.rate_limits (LIKE public.rate_limits INCLUDING ALL);
-- Partners can reuse the same example addresses without colliding.
ALTER TABLE pulse_test.users DROP CONSTRAINT users_email_key;
ALTER TABLE pulse_test.users ADD UNIQUE (partner_id,email);
