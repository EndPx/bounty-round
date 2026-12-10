-- Run only against an isolated migrated fixture database.
BEGIN;
DO $test$
DECLARE
  draft uuid := '20000000-0000-4000-8000-000000000001';
  rev uuid := '20000000-0000-4000-8000-000000000002';
  public_id uuid;
  private_id uuid;
  package_id uuid;
  run_id uuid;
  job_id uuid;
  bounty_id uuid;
  artifact_id uuid;
BEGIN
  BEGIN
    INSERT INTO draft_revisions(draft_id,version,proposal_json,proposal_sha256,state)
    VALUES(draft,1,'{}',repeat('3',64),'draft');
    RAISE EXCEPTION 'duplicate revision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO grader_suites(draft_revision_id,visibility,contents) VALUES(rev,'private','[]') RETURNING id INTO private_id;
  INSERT INTO grader_suites(draft_revision_id,visibility,contents) VALUES(rev,'public','[]') RETURNING id INTO public_id;
  INSERT INTO grader_packages(draft_revision_id,platform_actor_id,checker_version,package_sha256,checker_runtime_digest,public_cases_digest,final_cases_commitment,final_cases_digest,private_bundle_ref,public_suite_id,salt)
  VALUES(rev,'fixture','code-tests-v1',repeat('3',64),repeat('4',64),repeat('5',64),repeat('6',64),repeat('f',64),private_id,public_id,decode(repeat('ab',32),'hex')) RETURNING id INTO package_id;
  BEGIN
    INSERT INTO grader_packages(draft_revision_id,platform_actor_id,checker_version,package_sha256,checker_runtime_digest,public_cases_digest,final_cases_commitment,final_cases_digest,private_bundle_ref,public_suite_id,salt)
    VALUES(rev,'fixture','code-tests-v1',repeat('7',64),repeat('4',64),repeat('5',64),repeat('8',64),repeat('e',64),private_id,public_id,decode(repeat('ab',32),'hex'));
    RAISE EXCEPTION 'duplicate package accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO preflight_runs(grader_package_id,attempt,state,policy_version) VALUES(package_id,1,'queued','code-tests-v1') RETURNING id INTO run_id;
  BEGIN
    INSERT INTO preflight_runs(grader_package_id,attempt,state,policy_version) VALUES(package_id,2,'queued','code-tests-v1');
    RAISE EXCEPTION 'second active preflight accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO approval_jobs(draft_revision_id,grader_package_id,preflight_run_id,manifest_sha256,report_sha256,signer_address,state,approval_onchain_id,approval_expires_at)
  VALUES(rev,package_id,run_id,repeat('9',64),repeat('a',64),'fixture','queued','fixture:1',now()+interval '1 hour') RETURNING id INTO job_id;
  BEGIN
    INSERT INTO approval_jobs(draft_revision_id,grader_package_id,preflight_run_id,manifest_sha256,report_sha256,signer_address,state,approval_onchain_id,approval_expires_at)
    VALUES(rev,package_id,run_id,repeat('9',64),repeat('a',64),'fixture','queued','fixture:2',now()+interval '1 hour');
    RAISE EXCEPTION 'duplicate ACC accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO bounties(approval_job_id,chain_id,realm_path,onchain_bounty_id,state,prize_token_path,prize_amount_atomic,cutoff_at,grading_at,claim_at)
    VALUES(job_id,'arena-local','arena','fixture:1','open','token',0,now(),now()+interval '1 hour',now()+interval '2 hours');
    RAISE EXCEPTION 'zero amount accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  INSERT INTO bounties(approval_job_id,chain_id,realm_path,onchain_bounty_id,state,prize_token_path,prize_amount_atomic,cutoff_at,grading_at,claim_at)
  VALUES(job_id,'arena-local','arena','fixture:1','open','token',1000000,now(),now()+interval '1 hour',now()+interval '2 hours') RETURNING id INTO bounty_id;
  INSERT INTO entry_artifacts(bounty_id,declared_wallet,source_sha256,source_bytes,expires_at)
  VALUES(bounty_id,'fixture-wallet',repeat('a',64),'x',now()) RETURNING id INTO artifact_id;
  BEGIN
    INSERT INTO entries(bounty_id,artifact_id,wallet_address,revision,registration_seq,register_tx_hash)
    VALUES(bounty_id,artifact_id,'wrong-wallet',1,1,repeat('b',64));
    RAISE EXCEPTION 'cross-wallet artifact accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  INSERT INTO entries(bounty_id,artifact_id,wallet_address,revision,registration_seq,register_tx_hash)
  VALUES(bounty_id,artifact_id,'fixture-wallet',1,1,repeat('b',64));
  BEGIN
    INSERT INTO entries(bounty_id,artifact_id,wallet_address,revision,registration_seq,register_tx_hash)
    VALUES(bounty_id,artifact_id,'fixture-wallet',1,2,repeat('c',64));
    RAISE EXCEPTION 'duplicate registration accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO chain_receipts(draft_revision_id,approval_job_id,bounty_id,chain_id,tx_hash,action,status,block_height)
  VALUES(rev,job_id,bounty_id,'arena-local',repeat('c',64),'funding','confirmed',1);
  BEGIN
    INSERT INTO chain_receipts(draft_revision_id,approval_job_id,bounty_id,chain_id,tx_hash,action,status,block_height)
    VALUES(rev,job_id,bounty_id,'arena-local',repeat('d',64),'funding','confirmed',2);
    RAISE EXCEPTION 'second confirmed funding accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RAISE NOTICE 'PASS revision, package, active preflight, ACC, positive prize, registration, receipt constraints';
END;
$test$;
ROLLBACK;
