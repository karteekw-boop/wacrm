-- Additive workspace setup: no automatic creation on migration, no edits
-- to existing contact values, pipelines, deals, or active automations.
CREATE OR REPLACE FUNCTION public.install_abax_real_estate_preset(p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := auth.uid();
  field_name_value text;
  pipeline_value record;
  pipeline_id_value uuid;
  fields_created integer := 0;
  pipelines_created integer := 0;
BEGIN
  IF actor IS NULL OR NOT public.is_account_member(p_account_id,'admin') THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('abax-real-estate:' || p_account_id::text,0));
  FOREACH field_name_value IN ARRAY ARRAY['Client role','Property purpose','Property type','Preferred community','Project / building','Bedrooms','Budget minimum (AED)','Budget maximum (AED)','Purchase / move-in timeline','Payment preference','Lead source','Next follow-up date'] LOOP
    IF NOT EXISTS(SELECT 1 FROM public.custom_fields f WHERE f.account_id=p_account_id AND lower(btrim(f.field_name))=lower(field_name_value)) THEN
      INSERT INTO public.custom_fields(account_id,user_id,field_name,field_type)
      VALUES(p_account_id,actor,field_name_value,'text');
      fields_created := fields_created+1;
    END IF;
  END LOOP;
  FOR pipeline_value IN SELECT * FROM (VALUES
    ('Off-plan Sales',ARRAY['New inquiry','Qualified','Project shortlist','Consultation','Booking / EOI','Reservation','Contract / SPA']),
    ('Secondary Sales',ARRAY['New inquiry','Qualified','Property shortlist','Viewing','Offer','MOU / Form F','Transfer']),
    ('Leasing',ARRAY['New inquiry','Qualified','Property shortlist','Viewing','Offer','Tenancy contract','Move-in'])
  ) AS presets(name,stages) LOOP
    IF NOT EXISTS(SELECT 1 FROM public.pipelines p WHERE p.account_id=p_account_id AND lower(btrim(p.name))=lower(pipeline_value.name)) THEN
      INSERT INTO public.pipelines(account_id,user_id,name) VALUES(p_account_id,actor,pipeline_value.name) RETURNING id INTO pipeline_id_value;
      INSERT INTO public.pipeline_stages(pipeline_id,name,position,color)
      SELECT pipeline_id_value,stage_name,(ordinality-1)::integer,
        (ARRAY['#64748b','#2563eb','#0891b2','#7c3aed','#d97706','#0d9488','#16a34a'])[(ordinality)::integer]
      FROM unnest(pipeline_value.stages) WITH ORDINALITY AS stage(stage_name,ordinality);
      pipelines_created := pipelines_created+1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('fields_created',fields_created,'pipelines_created',pipelines_created);
END;
$$;
REVOKE ALL ON FUNCTION public.install_abax_real_estate_preset(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.install_abax_real_estate_preset(uuid) TO authenticated;
