-- Synthetic proposal. Apply only to an isolated local development database.
BEGIN;
INSERT INTO bounty_drafts (id, creator_address, access_token_digest)
VALUES ('20000000-0000-4000-8000-000000000001','fixture-creator',repeat('1',64))
ON CONFLICT DO NOTHING;
INSERT INTO draft_revisions (id,draft_id,version,proposal_json,proposal_sha256,state)
VALUES ('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',1,
'{"title":"Receipt parser fixture","prize":{"amountAtomic":"1000000"}}',repeat('2',64),'draft')
ON CONFLICT DO NOTHING;
COMMIT;
