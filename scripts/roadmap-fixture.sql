-- Disposable acceptance database only. Never seed a shared installation.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  person uuid := gen_random_uuid();
  ws uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  st uuid := gen_random_uuid();
  ticket uuid := gen_random_uuid();
  publisher uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  rule uuid := gen_random_uuid();
  org uuid;
  customer uuid;
  request_id uuid;
BEGIN
  IF current_database() NOT IN ('roadmap_test','partner_test') OR EXISTS (SELECT 1 FROM users) THEN
    RAISE EXCEPTION 'Requires an empty disposable roadmap_test or partner_test';
  END IF;
  INSERT INTO users(id,name,email,password_hash) VALUES(person,'Test editor','editor@roadmap.invalid','no-password');
  INSERT INTO sessions(user_id,token_hash,expires_at)
  VALUES(person,encode(sha256(convert_to(current_setting('kanbrix.fixture_token'),'UTF8')),'hex'),now()+interval '1 hour');
  INSERT INTO workspaces(id,name,slug,owner_id) VALUES(ws,'Roadmap','roadmap',person);
  INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(ws,person,'Owner');
  INSERT INTO projects(id,workspace_id,name,project_key,issue_counter) VALUES(project,ws,'Release','REL',1);
  INSERT INTO issue_statuses(id,project_id,name,category) VALUES(st,project,'Open','Todo');
  INSERT INTO issues(id,project_id,issue_number,title,status_id,reporter_id,description)
  VALUES(ticket,project,1,'Rollout confirmation',st,person,'Do not repeat this token=fixture-secret');
  INSERT INTO comments(issue_id,author_id,body,is_internal) VALUES(ticket,person,'Private engineering note',true);
  IF current_database()='roadmap_test' THEN
    INSERT INTO service_portals(project_id,slug,title,enabled) VALUES(project,'rollout','Rollout',true);
    FOR n IN 1..3 LOOP
      org := ('10000000-0000-4000-8000-00000000000'||n)::uuid;
      request_id := ('20000000-0000-4000-8000-00000000000'||n)::uuid;
      INSERT INTO customer_organizations(id,workspace_id,name) VALUES(org,ws,'Client '||n);
      INSERT INTO portal_customers(workspace_id,customer_org_id,email,name,password_hash)
        VALUES(ws,org,'client'||n||'@roadmap.invalid','Client '||n,'no-password') RETURNING id INTO customer;
      INSERT INTO portal_sessions(customer_id,token_hash,expires_at)
        VALUES(customer,encode(sha256(convert_to(current_setting('kanbrix.fixture_token')||'-client-'||n,'UTF8')),'hex'),now()+interval '1 hour');
      INSERT INTO issues(id,project_id,issue_number,title,status_id,reporter_id,customer_org_id,reporter_email)
        VALUES(request_id,project,n+1,CASE n WHEN 2 THEN 'Failure on export!' WHEN 3 THEN 'Export failure CSV' ELSE 'Export failure' END,st,person,org,'client'||n||'@roadmap.invalid');
      INSERT INTO comments(issue_id,author_id,body) VALUES(request_id,person,'Client-specific message '||n);
    END LOOP;
    INSERT INTO issues(project_id,issue_number,title,status_id,reporter_id,updated_at)
      SELECT project,n+4,'Export permissions request '||n,st,person,now()+interval '1 second'
      FROM generate_series(1,510) n;
    UPDATE projects SET issue_counter=514 WHERE id=project;
  END IF;
  IF current_database()='partner_test' THEN
    INSERT INTO users(id,name,email,password_hash) VALUES
      (publisher,'Publisher','publisher@roadmap.invalid','no-password'),
      (outsider,'Outsider','outsider@roadmap.invalid','no-password');
    INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(ws,publisher,'Admin');
    INSERT INTO workspace_automation_rules(id,workspace_id,name,trigger,action_type,action_config)
      VALUES(rule,ws,'Publisher check','issue.created','post_comment','{"body":"Publisher check"}'),
      (gen_random_uuid(),ws,'Active recipient','issue.created','notify_user',jsonb_build_object('user_id',publisher,'message','Delivery check')),
      (gen_random_uuid(),ws,'Removed recipient','issue.created','notify_user',jsonb_build_object('user_id',outsider)),
      (gen_random_uuid(),ws,'Removed assignee','issue.created','assign_user',jsonb_build_object('user_id',outsider));
    INSERT INTO automation_versions(rule_id,actor_id,definition) VALUES(rule,publisher,'{}');
    INSERT INTO automation_events(workspace_id,issue_id,trigger) VALUES(ws,ticket,'issue.created');
  END IF;
END $$;
COMMIT;
