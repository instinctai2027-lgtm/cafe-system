-- A customer does not have to leave a phone number.
--
-- The counter meets people who will not give one: a tourist paying cash, somebody
-- who just wants a name on the bill, a regular the cashier already knows. Until
-- now that meant no record at all, or a made-up number, which is worse.
--
-- Only the NOT NULL is dropped. The existing unique index on (tenant_id, phone)
-- already treats NULLs as distinct, so two customers may both have no number
-- while a number that is given stays unique inside the organisation, and
-- ON CONFLICT (tenant_id, phone) keeps working unchanged. Existing rows keep
-- their numbers untouched: nothing is rewritten and nothing is lost.

ALTER TABLE "customers" ALTER COLUMN "phone" DROP NOT NULL;
