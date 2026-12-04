-- STAGING only. The accounts, NCP and test objects roll back together.
begin;
set local lock_timeout='5s';
do $test$
declare opener uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); manager uuid; ticket uuid; v_issue uuid;
  v integer; outer_v integer; preserved jsonb; file_path text; action_file text; failed boolean;
begin
  select user_id into strict manager from user_roles where role='admin' order by user_id limit 1;
  insert into auth.users(id,email) values(opener,opener||'@example.invalid'),(outsider,outsider||'@example.invalid');
  insert into user_roles(user_id,email,username,full_name,role) values
    (opener,opener||'@example.invalid','qa_'||left(opener::text,8),'QA mở NCP','ipqc'),
    (outsider,outsider||'@example.invalid','qa_'||left(outsider::text,8),'QA ngoài NCP','ipqc')
  on conflict(user_id) do update set role=excluded.role;
  perform set_config('request.jwt.claim.sub',opener::text,true);
  ticket:=ncp_m_create(gen_random_uuid(),'{"source":"Nội bộ","reference":"Tham chiếu cũ"}',
    '[{"title":"Lỗi QA","description":"Nội dung cũ","suspect_qty":3,"reference_ng_qty":1}]');
  select id,version into strict v_issue,v from ncp_m_issue where case_id=ticket;
  perform ncp_m_work(v_issue,v,'draft',jsonb_build_object('root_occurrence','Nguyên nhân giữ lại',
    'actions',jsonb_build_object('ps_tam_thoi',jsonb_build_array(jsonb_build_object('row_id',gen_random_uuid(),'content','Đối sách giữ lại')))));
  select actions into strict preserved from ncp_m_issue where id=v_issue;
  action_file:=v_issue||'/occurrence--'||gen_random_uuid()||'_nguyen-nhan.pdf';
  file_path:=v_issue||'/defect--'||gen_random_uuid()||'_loi.pdf';
  execute 'set local role authenticated';
  insert into storage.objects(bucket_id,name,owner_id) values('ncp-issue-evidence',action_file,opener::text);
  execute 'reset role';
  perform set_config('request.jwt.claim.sub','',true);
  insert into storage.objects(bucket_id,name,owner_id) values('ncp-issue-evidence',file_path,opener::text);
  perform set_config('request.jwt.claim.sub',opener::text,true);
  execute 'set local role authenticated';
  outer_v:=ncp_m_save_ticket_info(ticket,null,'{"source":"Nội bộ","reference":"Tham chiếu mới","note":"Ghi chú QA","version":1}');
  if outer_v<>2 then raise exception 'Ticket version not advanced'; end if;
  select version into strict v from ncp_m_issue where id=v_issue;
  if ncp_m_save_ticket_info(ticket,v_issue,jsonb_build_object('title','Lỗi QA','description','Nội dung đã lưu',
    'due_on','2099-01-03','suspect_qty',6,'reference_ng_qty',2,'version',v))<>v+1 then raise exception 'Issue version not advanced'; end if;
  if not exists(select 1 from ncp_m_issue n where n.id=v_issue and n.actions=preserved and n.root_occurrence='Nguyên nhân giữ lại'
    and n.suspect_qty=6 and n.reference_ng_qty=2 and n.due_on='2099-01-03') then raise exception 'Issue data not preserved'; end if;
  if (select count(*) from ncp_form_evidence(v_issue::text))<>2 then raise exception 'Ticket update changed evidence'; end if;
  if not exists(select 1 from ncp_m_event e where e.issue_id=v_issue and e.actor=opener
    and e.snapshot->'ticket_changes'->'reference'->>'after'='Tham chiếu mới')
    or not exists(select 1 from ncp_m_event e where e.issue_id=v_issue and e.actor=opener
    and e.snapshot->'ticket_changes'->'description'->>'before'='Nội dung cũ')
    or not exists(select 1 from ncp_m_event e where e.issue_id=v_issue and e.action='info_file_added' and e.actor=opener)
    then raise exception 'Information or evidence audit missing'; end if;
  failed:=false;
  begin perform ncp_m_save_ticket_info(ticket,v_issue,jsonb_build_object('title','Lỗi QA','version',v));
  exception when raise_exception then failed:=true; end;
  if not failed then raise exception 'Stale issue overwrite accepted'; end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  failed:=false;
  begin perform ncp_m_save_ticket_info(ticket,null,'{"source":"Nội bộ","version":2}');
  exception when insufficient_privilege then failed:=true; end;
  if not failed then raise exception 'Outsider changed ticket'; end if;
  perform set_config('request.jwt.claim.sub',manager::text,true);
  if not ncp_m_defect_removal(v_issue,file_path,false) then raise exception 'No removal receipt'; end if;
  failed:=false;
  begin perform ncp_m_defect_removal(v_issue,file_path,true);
  exception when raise_exception then failed:=true; end;
  if not failed or not exists(select 1 from ncp_m_event e where e.issue_id=v_issue
    and e.action='info_file_delete_pending' and e.actor=manager)
    or (select count(*) from ncp_form_evidence(v_issue::text))<>2 then raise exception 'Removal receipt bypassed Storage'; end if;
  execute 'reset role';
end;
$test$;
select 'PASS opener, versions, outsider denial, information history, evidence and preserved countermeasures' as result;
rollback;
