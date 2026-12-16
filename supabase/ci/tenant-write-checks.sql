BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'owner-a@ci.test'),
  ('b0000000-0000-4000-8000-000000000002', 'owner-b@ci.test');

DO $$
DECLARE
  v_a UUID;
  v_b UUID;
BEGIN
  SELECT account_id INTO v_a FROM profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  SELECT account_id INTO v_b FROM profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
  IF v_a IS NULL OR v_b IS NULL THEN
    RAISE EXCEPTION 'signup trigger did not create the two accounts';
  END IF;
  PERFORM set_config('ci.account_a', v_a::text, true);
  PERFORM set_config('ci.account_b', v_b::text, true);

  INSERT INTO contacts (id, user_id, account_id, phone)
  VALUES ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', v_a, '15550000001'),
         ('c0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002', v_b, '15550000002');
  INSERT INTO conversations (id, user_id, account_id, contact_id)
  VALUES ('d0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', v_a, 'c0000000-0000-4000-8000-00000000000a');
  INSERT INTO messages (id, conversation_id, sender_type, content_text)
  VALUES ('e0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'customer', 'original');
  INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token)
  VALUES ('a0000000-0000-4000-8000-000000000001', v_a, '100000000000001', 'enc');
  INSERT INTO pipelines (id, user_id, account_id, name)
  VALUES ('f0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', v_a, 'A pipeline'),
         ('f0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002', v_b, 'B pipeline');
  INSERT INTO pipeline_stages (id, pipeline_id, name)
  VALUES ('f1000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'A stage'),
         ('f1000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000b', 'B stage');

  ALTER TABLE deals DISABLE TRIGGER deals_enforce_pipeline_account;
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, status)
  VALUES ('b0000000-0000-4000-8000-000000000002', v_b, 'f0000000-0000-4000-8000-00000000000a',
          'f1000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000b', 'planted', 999999, 'open');
  ALTER TABLE deals ENABLE TRIGGER deals_enforce_pipeline_account;
END;
$$;

SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_count INTEGER;
  v_pipeline JSONB;
BEGIN
  INSERT INTO messages (conversation_id, sender_type, sender_id, content_text)
  VALUES ('d0000000-0000-4000-8000-00000000000a', 'agent', 'a0000000-0000-4000-8000-000000000001', 'own reply');

  BEGIN
    INSERT INTO messages (conversation_id, sender_type, content_text)
    VALUES ('d0000000-0000-4000-8000-00000000000a', 'customer', 'forged');
    RAISE EXCEPTION 'an agent inserted a customer message';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO messages (conversation_id, sender_type, sender_id, content_text)
    VALUES ('d0000000-0000-4000-8000-00000000000a', 'agent', 'b0000000-0000-4000-8000-000000000002', 'impersonated');
    RAISE EXCEPTION 'an agent inserted a message as another user';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    UPDATE messages SET content_text = 'rewritten' WHERE id = 'e0000000-0000-4000-8000-00000000000a';
    RAISE EXCEPTION 'an agent rewrote a customer message';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    DELETE FROM messages WHERE id = 'e0000000-0000-4000-8000-00000000000a';
    RAISE EXCEPTION 'an agent deleted a customer message';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  UPDATE whatsapp_config SET mirror_inbound_media = true WHERE account_id = current_setting('ci.account_a')::uuid;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'an admin could not change the media retention setting';
  END IF;

  BEGIN
    UPDATE whatsapp_config SET phone_number_id = '100000000000002' WHERE account_id = current_setting('ci.account_a')::uuid;
    RAISE EXCEPTION 'an admin changed phone_number_id without Meta verification';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token)
    VALUES ('a0000000-0000-4000-8000-000000000001', current_setting('ci.account_a')::uuid, '100000000000003', 'x');
    RAISE EXCEPTION 'an admin inserted a whatsapp_config row directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- The configured number is pinned by the database, not by a caller.
  INSERT INTO broadcasts (id, user_id, account_id, name, template_name)
  VALUES ('b1000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001',
          current_setting('ci.account_a')::uuid, 'sender pin test', 'test_template');
  IF (SELECT sender_phone_number_id FROM broadcasts WHERE id='b1000000-0000-4000-8000-00000000000a') IS DISTINCT FROM '100000000000001' THEN
    RAISE EXCEPTION 'Campaign was not pinned to its configured number';
  END IF;
  BEGIN
    UPDATE broadcasts SET sender_phone_number_id='100000000000099' WHERE id='b1000000-0000-4000-8000-00000000000a';
    RAISE EXCEPTION 'Campaign sender was changed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO broadcasts (user_id, account_id, name, template_name, sender_phone_number_id)
    VALUES ('a0000000-0000-4000-8000-000000000001', current_setting('ci.account_a')::uuid, 'forged', 'test_template', '100000000000099');
    RAISE EXCEPTION 'Campaign accepted a forged sender';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF (public.install_abax_real_estate_preset(current_setting('ci.account_a')::uuid)->>'fields_created')::integer <> 12 THEN
    RAISE EXCEPTION 'Real estate field setup incomplete';
  END IF;
  IF (public.install_abax_real_estate_preset(current_setting('ci.account_a')::uuid)->>'pipelines_created')::integer <> 0 THEN
    RAISE EXCEPTION 'Real estate setup not idempotent';
  END IF;
  IF (SELECT count(*) FROM pipelines WHERE account_id=current_setting('ci.account_a')::uuid AND name IN ('Off-plan Sales','Secondary Sales','Leasing')) <> 3 THEN
    RAISE EXCEPTION 'Real estate pipeline setup incomplete';
  END IF;
  IF (SELECT count(*) FROM pipeline_stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE p.account_id=current_setting('ci.account_a')::uuid AND p.name IN ('Off-plan Sales','Secondary Sales','Leasing')) <> 21 THEN
    RAISE EXCEPTION 'Real estate stages incomplete';
  END IF;
  BEGIN
    PERFORM public.install_abax_real_estate_preset(current_setting('ci.account_b')::uuid);
    RAISE EXCEPTION 'Foreign workspace setup permitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  v_pipeline := public.dashboard_overview(30, 'UTC') -> 'pipeline';
  IF (SELECT (s ->> 'dealCount')::int FROM jsonb_array_elements(v_pipeline -> 'stages') s
      WHERE s ->> 'id' = 'f1000000-0000-4000-8000-00000000000a') <> 0 THEN
    RAISE EXCEPTION 'another account''s deal was counted on this account''s dashboard';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

DO $$
BEGIN
  BEGIN
    INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, status)
    VALUES ('b0000000-0000-4000-8000-000000000002', current_setting('ci.account_b')::uuid,
            'f0000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-00000000000a',
            'c0000000-0000-4000-8000-00000000000b', 'cross-tenant', 1, 'open');
    RAISE EXCEPTION 'a deal was created on another account''s pipeline';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, status)
  VALUES ('b0000000-0000-4000-8000-000000000002', current_setting('ci.account_b')::uuid,
          'f0000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-00000000000b',
          'c0000000-0000-4000-8000-00000000000b', 'own deal', 1, 'open');

  BEGIN
    UPDATE deals SET stage_id = 'f1000000-0000-4000-8000-00000000000a', pipeline_id = 'f0000000-0000-4000-8000-00000000000a'
    WHERE title = 'own deal';
    RAISE EXCEPTION 'a deal was moved onto another account''s stage';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  RAISE NOTICE 'tenant write checks passed';
END;
$$;

-- Exercise channel assignment invariants in a separate synthetic fixture.
RESET ROLE;
INSERT INTO auth.users(id,email) VALUES ('a1000000-0000-4000-8000-000000000003','agent@ci.test');
DO $$
DECLARE
  a uuid := current_setting('ci.account_a')::uuid;
  b uuid := current_setting('ci.account_b')::uuid;
  agent uuid := 'a1000000-0000-4000-8000-000000000003';
  owner_a uuid := 'a0000000-0000-4000-8000-000000000001';
  owner_b uuid := 'b0000000-0000-4000-8000-000000000002';
  ch uuid := 'ca000000-0000-4000-8000-000000000001';
BEGIN
  UPDATE public.profiles SET account_id=a,account_role='agent' WHERE user_id=agent;
  INSERT INTO public.whatsapp_channels(id,account_id,phone_number_id,state)
    VALUES(ch,a,'100000000000088','pending');
  PERFORM public.set_pending_channel_assignment(a,owner_a,ch,agent,true);
  IF NOT EXISTS(SELECT 1 FROM public.whatsapp_channel_assignments WHERE channel_id=ch AND user_id=agent) THEN
    RAISE EXCEPTION 'Assignment was not stored';
  END IF;
  BEGIN
    PERFORM public.set_pending_channel_assignment(a,owner_b,ch,agent,true);
    RAISE EXCEPTION 'Foreign administrator could change assignments';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.whatsapp_channel_assignments(account_id,channel_id,user_id) VALUES(a,ch,owner_b);
    RAISE EXCEPTION 'Foreign workspace member could be assigned';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  PERFORM public.set_pending_channel_assignment(a,owner_a,ch,agent,false);
  IF EXISTS(SELECT 1 FROM public.whatsapp_channel_assignments WHERE channel_id=ch AND user_id=agent) THEN
    RAISE EXCEPTION 'Assignment removal failed';
  END IF;
  PERFORM public.set_pending_channel_assignment(a,owner_a,ch,agent,true);
  UPDATE public.profiles SET account_role='viewer' WHERE user_id=agent;
  IF EXISTS(SELECT 1 FROM public.whatsapp_channel_assignments WHERE channel_id=ch AND user_id=agent) THEN
    RAISE EXCEPTION 'Role change retained old channel assignment';
  END IF;
  PERFORM public.set_pending_channel_assignment(a,owner_a,ch,agent,true);
  UPDATE public.profiles SET account_id=b WHERE user_id=agent;
  IF EXISTS(SELECT 1 FROM public.whatsapp_channel_assignments WHERE channel_id=ch AND user_id=agent) THEN
    RAISE EXCEPTION 'Workspace move retained old channel assignment';
  END IF;
END;
$$;
ROLLBACK;
