-- SCN-14: transactional admission undo, authorization and ledger reconciliation.
-- All fixtures and changes are rolled back. No database reset is required.
begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

insert into auth.users (id, aud, role, email) values
 ('00000000-0000-0000-0000-00000000aa01','authenticated','authenticated','owner-undo@test.dev'),
 ('00000000-0000-0000-0000-00000000aa02','authenticated','authenticated','manager-undo@test.dev'),
 ('00000000-0000-0000-0000-00000000aa03','authenticated','authenticated','door-undo@test.dev');

insert into public.organizations (id,name,slug) values
 ('00000000-0000-0000-0000-00000000ab01','Undo test','pgtap-undo-org');

insert into public.memberships (org_id,user_id,role,active) values
 ('00000000-0000-0000-0000-00000000ab01','00000000-0000-0000-0000-00000000aa01','owner',true),
 ('00000000-0000-0000-0000-00000000ab01','00000000-0000-0000-0000-00000000aa02','manager',true),
 ('00000000-0000-0000-0000-00000000ab01','00000000-0000-0000-0000-00000000aa03','door_staff',true);

insert into public.events (id,org_id,title,slug,starts_at,ends_at,timezone,status,currency,hold_minutes) values
 ('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000ab01','Undo event','pgtap-undo-event',now()+interval '2 days',now()+interval '3 days','America/Asuncion','published','PYG',30);

insert into public.ticket_types (id,event_id,name,price_minor,quantity,sort_order) values
 ('00000000-0000-0000-0000-00000000ad01','00000000-0000-0000-0000-00000000ac01','General',50000,100,0);

insert into public.orders (id,event_id,reference,buyer_name,buyer_email,buyer_phone,status,total_minor,currency) values
 ('00000000-0000-0000-0000-00000000ae01','00000000-0000-0000-0000-00000000ac01','UN0001','Undo family','family-undo@test.dev','0971000001','approved',200000,'PYG');

insert into public.order_items (id,order_id,event_id,ticket_type_id,quantity,unit_price_minor,delivery_mode,holder_names) values
 ('00000000-0000-0000-0000-00000000af01','00000000-0000-0000-0000-00000000ae01','00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000ad01',4,50000,'group',array['Undo family']);

insert into public.tickets (id,order_id,order_item_id,event_id,ticket_type_id,holder_name,entries,kid,status) values
 ('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-00000000ae01','00000000-0000-0000-0000-00000000af01','00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000ad01','Undo family',4,1,'issued');

select ok(not has_function_privilege('anon','public.undo_admission(uuid,uuid,uuid)','EXECUTE'),'anonymous role cannot execute undo');
select ok(not has_table_privilege('authenticated','public.scan_reversals','INSERT'),'authenticated role cannot forge reversals');
select ok(has_function_privilege('authenticated','public.undo_admission(uuid,uuid,uuid)','EXECUTE'),'authenticated role reaches the authorization gate');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000aa01',true);

-- Two separate admissions on the owner device: one entry, then three entries.
create temporary table undo_batch on commit drop as
select jsonb_build_array(
 jsonb_build_object('id','00000000-0000-0000-0000-00000000b201','scannedAt',floor(extract(epoch from clock_timestamp()-interval '5 seconds')*1000)::bigint,'outcome','admitted','entries',1,'notInPack',false,'ticketId','00000000-0000-0000-0000-00000000b001','gate','A'),
 jsonb_build_object('id','00000000-0000-0000-0000-00000000b202','scannedAt',floor(extract(epoch from clock_timestamp()-interval '1 second')*1000)::bigint,'outcome','manual_admitted','entries',3,'notInPack',false,'ticketId','00000000-0000-0000-0000-00000000b001','gate','A')
) as payload;

select lives_ok($$select public.sync_scans('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','A',(select payload from undo_batch),0)$$,'group admissions synchronize');
select is((select entries_used from public.tickets where id='00000000-0000-0000-0000-00000000b001'),4,'group pass is fully used');

select throws_ok($$select public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b201')$$,'P0001','not_latest_admission','older admission cannot be undone');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000aa03',true);
select throws_ok($$select public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b202')$$,'42501','not allowed','door staff cannot undo');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000aa02',true);
select throws_ok($$select public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b202')$$,'42501','device_not_allowed','manager cannot undo another registered device');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000aa01',true);
select is((public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b202')->>'entries_restored')::integer,3,'undo restores precisely the latest admission entries');
select is((select entries_used from public.tickets where id='00000000-0000-0000-0000-00000000b001'),1,'earlier admission remains active');
select is((select entries from public.scan_events where id='00000000-0000-0000-0000-00000000b202'),3,'original admission is preserved');
select is((select count(*) from public.scan_reversals where scan_id='00000000-0000-0000-0000-00000000b202'),1::bigint,'exactly one reversal exists');
select is((public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b202')->>'replayed')::boolean,true,'duplicate undo is idempotent');
select is((select entries_used from public.tickets where id='00000000-0000-0000-0000-00000000b001'),1,'retry does not restore entries twice');
select is((select count(*) from public.audit_log where action='scan.undone' and entity_id='00000000-0000-0000-0000-00000000b202'),1::bigint,'exactly one audit record exists');
select throws_ok($$select public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b201')$$,'P0001','not_latest_admission','undo cannot walk backwards through history');

select lives_ok($$select public.sync_scans('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','A',(select payload from undo_batch),0)$$,'original synchronization batch may be replayed');
select is((select entries_used from public.tickets where id='00000000-0000-0000-0000-00000000b001'),1,'sync replay cannot reinstate undone entries');
select is((public.get_event_pack('00000000-0000-0000-0000-00000000ac01')->>'version')::integer,2,'pack uses version 2');
select is(jsonb_array_length(public.get_event_pack('00000000-0000-0000-0000-00000000ac01')->'reversals'),1,'pack includes reversal');
select is(jsonb_array_length(public.get_scan_delta('00000000-0000-0000-0000-00000000ac01',clock_timestamp())->'reversals'),1,'complete delta includes reversal despite cursor');
select is((public.get_scan_report('00000000-0000-0000-0000-00000000ac01')#>>'{totals,entries_admitted}')::integer,1,'report counts net admissions');
select is((public.get_scan_report('00000000-0000-0000-0000-00000000ac01')#>>'{totals,entries_restored}')::integer,3,'report records restored entries');
select ok((select scan_reversal_id is not null from public.list_scan_history_v2('00000000-0000-0000-0000-00000000ac01') where scan_id='00000000-0000-0000-0000-00000000b202'),'history identifies reversed admission');

-- Move the earlier scan to a separate device to isolate expiration testing.
insert into public.devices (id,event_id,user_id) values ('00000000-0000-0000-0000-00000000b102','00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000aa01');
update public.scan_events set device_id='00000000-0000-0000-0000-00000000b102',scanned_at=clock_timestamp()-interval '61 seconds',received_at=clock_timestamp()-interval '61 seconds' where id='00000000-0000-0000-0000-00000000b201';
select throws_ok($$select public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b102','00000000-0000-0000-0000-00000000b201')$$,'P0001','undo_window_expired','expired admission cannot be undone');

-- SCN-26: simultaneous admissions must use the same deterministic ordering
-- as the scanner, without inventing different admission timestamps.
create temporary table simultaneous_batch on commit drop as
with stamp as materialized (
  select floor(extract(epoch from clock_timestamp())*1000)::bigint as ms
)
select jsonb_build_array(
  jsonb_build_object('id','00000000-0000-0000-0000-00000000b302','scannedAt',ms,'outcome','admitted','entries',1,'notInPack',false,'ticketId','00000000-0000-0000-0000-00000000b001','gate','A'),
  jsonb_build_object('id','00000000-0000-0000-0000-00000000b301','scannedAt',ms,'outcome','admitted','entries',1,'notInPack',false,'ticketId','00000000-0000-0000-0000-00000000b001','gate','A')
) as payload from stamp;

select lives_ok($$select public.sync_scans('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','A',(select payload from simultaneous_batch),0)$$,'simultaneous admissions synchronize');
select throws_ok($$select public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b302')$$,'P0001','not_latest_admission','larger UUID cannot be undone when timestamps match');
select is((public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b301')->>'entries_restored')::integer,1,'smallest UUID is the deterministic undo candidate');
select is((select entries_used from public.tickets where id='00000000-0000-0000-0000-00000000b001'),2,'undo restores only one simultaneous admission');
select throws_ok($$select public.undo_admission('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b302')$$,'P0001','not_latest_admission','undo cannot fall back to another simultaneous admission');

-- Offline reversal and admission arrive together, even after a long disconnect.
create temporary table offline_undo_batch on commit drop as
with stamp as materialized (
  select floor(extract(epoch from clock_timestamp()-interval '10 minutes')*1000)::bigint as ms
)
select jsonb_build_array(jsonb_build_object(
  'id','00000000-0000-0000-0000-00000000b401',
  'scannedAt',ms,'outcome','admitted','entries',2,'notInPack',false,
  'ticketId','00000000-0000-0000-0000-00000000b001','gate','A','staff','owner-undo@test.dev',
  'localUndo',jsonb_build_object('id','00000000-0000-0000-0000-00000000b501','at',ms+10000)
)) as payload from stamp;

select lives_ok($$select public.sync_scans('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b103','A',(select payload from offline_undo_batch),0)$$,'delayed offline reversal uploads atomically');
select is((select entries_used from public.tickets where id='00000000-0000-0000-0000-00000000b001'),2,'offline reversal does not increase active attendance');
select is((select entries from public.scan_events where id='00000000-0000-0000-0000-00000000b401'),2,'original offline admission is retained');
select is((select scan_id from public.scan_reversals where id='00000000-0000-0000-0000-00000000b501'),'00000000-0000-0000-0000-00000000b401'::uuid,'client reversal identity is preserved');
select lives_ok($$select public.sync_scans('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b103','A',(select payload from offline_undo_batch),0)$$,'offline reversal retry is idempotent');
select is((select count(*) from public.audit_log where action='scan.undone' and entity_id='00000000-0000-0000-0000-00000000b401'),1::bigint,'offline reversal is audited once');
select throws_ok($$select public.sync_scans('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b103','A',(select jsonb_set(payload,'{0,localUndo,id}','"00000000-0000-0000-0000-00000000b502"') from offline_undo_batch),0)$$,'22023','offline_undo_conflict','different reversal cannot replace original');
select throws_ok($$select public.sync_scans('00000000-0000-0000-0000-00000000ac01','00000000-0000-0000-0000-00000000b103','A',(select jsonb_set(jsonb_set(payload,'{0,id}','"00000000-0000-0000-0000-00000000b402"'),'{0,localUndo,at}',to_jsonb((payload#>>'{0,scannedAt}')::bigint+60000)) from offline_undo_batch),0)$$,'22023','offline_undo_invalid','exactly sixty seconds is expired');
select is((select count(*) from public.scan_events where id='00000000-0000-0000-0000-00000000b402'),0::bigint,'failed reversal rolls back its admission');

select * from finish();
rollback;
