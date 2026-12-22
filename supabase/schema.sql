-- Fresh-install schema for a new empty Supabase project.

-- ===== supabase/migrations/20261006000000_initial_schema.sql =====
-- PostgreSQL Schema Migration for Student Project Hub
-- Spec Version 1 (Prompt 3)

-- 1. Custom Enum Types
CREATE TYPE user_kind_enum AS ENUM ('student', 'staff');
CREATE TYPE gender_enum AS ENUM ('female', 'male', 'other', 'prefer_not_to_say');
CREATE TYPE app_role_enum AS ENUM ('owner', 'moderator');
CREATE TYPE request_status_enum AS ENUM ('open', 'closed', 'full');
CREATE TYPE application_status_enum AS ENUM (
  'applied',
  'selected',
  'waitlisted',
  'rejected',
  'accepted',
  'declined',
  'expired',
  'withdrawn',
  'revoked'
);
CREATE TYPE room_member_role_enum AS ENUM ('lead', 'member', 'mentor');
CREATE TYPE room_member_status_enum AS ENUM ('active', 'left', 'removed');
CREATE TYPE task_status_enum AS ENUM ('todo', 'in_progress', 'done');
CREATE TYPE report_status_enum AS ENUM ('pending', 'under_review', 'dismissed', 'blocked', 'appealed');

-- 2. Core Tables Definition

-- Profiles (derived from auth.users)
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CONSTRAINT profiles_display_name_bounds
    CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 100),
  kind user_kind_enum NOT NULL,
  admission_year INT,
  department TEXT NOT NULL,
  gender gender_enum NOT NULL DEFAULT 'prefer_not_to_say',
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  is_deactivated BOOLEAN NOT NULL DEFAULT FALSE,
  consent_version TEXT NOT NULL DEFAULT 'pending',
  consent_given_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- App Roles (Owner / Moderator)
CREATE TABLE app_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role app_role_enum NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, role)
);

-- Team Requests
CREATE TABLE team_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status request_status_enum NOT NULL DEFAULT 'open',
  role_needed TEXT NOT NULL,
  headcount INT NOT NULL CONSTRAINT team_requests_headcount_range CHECK (headcount BETWEEN 1 AND 10),
  tags TEXT[] NOT NULL DEFAULT '{}',
  search_text TEXT NOT NULL DEFAULT '',
  filter_years INT[] NOT NULL DEFAULT '{}',
  filter_departments TEXT[] NOT NULL DEFAULT '{}',
  filter_genders gender_enum[] NOT NULL DEFAULT '{}',
  resume_required BOOLEAN NOT NULL DEFAULT FALSE,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Applications
CREATE TABLE applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES team_requests(id) ON DELETE CASCADE,
  applicant_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  note TEXT,
  status application_status_enum NOT NULL DEFAULT 'applied',
  expires_at TIMESTAMPTZ,
  CONSTRAINT applications_selected_invite_requires_expiry
    CHECK (status <> 'selected' OR expires_at IS NOT NULL),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(request_id, applicant_id)
);

-- Application Files (Resumes / Docs)
CREATE TABLE application_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes <= 10485760), -- 10 MB limit
  delete_after TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Rooms
CREATE TABLE rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL UNIQUE REFERENCES team_requests(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Room Members
CREATE TABLE room_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role room_member_role_enum NOT NULL DEFAULT 'member',
  status room_member_status_enum NOT NULL DEFAULT 'active',
  can_edit_tasks BOOLEAN NOT NULL DEFAULT FALSE,
  can_set_deadlines BOOLEAN NOT NULL DEFAULT FALSE,
  can_invite_mentors BOOLEAN NOT NULL DEFAULT FALSE,
  removed_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, user_id)
);

-- Room Events
CREATE TABLE room_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Mentor Invites
CREATE TABLE mentor_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES team_requests(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  invited_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status application_status_enum NOT NULL DEFAULT 'selected',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Lead Transfers
CREATE TABLE lead_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  current_lead_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  target_lead_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status application_status_enum NOT NULL DEFAULT 'applied',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Messages
CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  parent_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Reactions
CREATE TABLE reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(message_id, user_id, emoji)
);

-- Mentions
CREATE TABLE mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  mentioned_user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Room Files
CREATE TABLE room_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes <= 10485760),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tasks
CREATE TABLE tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  status task_status_enum NOT NULL DEFAULT 'todo',
  due_date TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Task Assignees
CREATE TABLE task_assignees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(task_id, user_id)
);

-- Task Comments
CREATE TABLE task_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Task Attachments
CREATE TABLE task_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Milestones
CREATE TABLE milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due_date TIMESTAMPTZ NOT NULL,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Meetings
CREATE TABLE meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  meeting_link TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  created_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Notifications
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Push Subscriptions
CREATE TABLE push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Reports
CREATE TABLE reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL, -- 'user' or 'request' or 'message'
  target_id UUID NOT NULL,
  reason TEXT NOT NULL,
  status report_status_enum NOT NULL DEFAULT 'pending',
  assigned_moderator_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Report Snapshots
CREATE TABLE report_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  snapshot_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Justifications
CREATE TABLE justifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  accused_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  content TEXT,
  deadline TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Appeals
CREATE TABLE appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  appellant_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status report_status_enum NOT NULL DEFAULT 'appealed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Audit Log (Insert-only)
CREATE TABLE audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- AI Usage
CREATE TABLE ai_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  query_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, usage_date)
);

-- 3. Row-Level Security Enforcements (Deny All by default)
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE mentor_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE mentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_assignees ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE justifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE appeals ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;

-- 4. Constraints & Triggers

-- Single-Level Subtask Trigger
CREATE OR REPLACE FUNCTION check_single_level_subtask()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    IF (SELECT parent_id FROM tasks WHERE id = NEW.parent_id) IS NOT NULL THEN
      RAISE EXCEPTION 'Subtasks cannot have subtasks (one level only)';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER enforce_single_level_subtask
BEFORE INSERT OR UPDATE ON tasks
FOR EACH ROW
EXECUTE FUNCTION check_single_level_subtask();

-- Prevent Audit Log Mutability Trigger
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries are immutable and cannot be updated or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER enforce_audit_log_immutability
BEFORE UPDATE OR DELETE ON audit_log
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_audit_log_mutation();

-- 5. Atomic SQL Helper Functions

-- Create Room Function (Idempotent)
CREATE OR REPLACE FUNCTION create_room_if_ready(p_request_id UUID)
RETURNS UUID AS $$
DECLARE
  v_room_id UUID;
  v_lead_id UUID;
  v_app RECORD;
BEGIN
  SELECT lead_id INTO v_lead_id FROM team_requests WHERE id = p_request_id;
  IF v_lead_id IS NULL THEN
    RAISE EXCEPTION 'Request not found';
  END IF;

  SELECT id INTO v_room_id FROM rooms WHERE request_id = p_request_id;
  
  IF v_room_id IS NULL THEN
    INSERT INTO rooms (request_id, lead_id)
    VALUES (p_request_id, v_lead_id)
    RETURNING id INTO v_room_id;

    -- Add Lead as Lead Member with full permissions
    INSERT INTO room_members (room_id, user_id, role, status, can_edit_tasks, can_set_deadlines, can_invite_mentors)
    VALUES (v_room_id, v_lead_id, 'lead', 'active', TRUE, TRUE, TRUE)
    ON CONFLICT (room_id, user_id) DO NOTHING;
  END IF;

  -- Add all currently accepted applicants
  FOR v_app IN SELECT applicant_id FROM applications WHERE request_id = p_request_id AND status = 'accepted' LOOP
    INSERT INTO room_members (room_id, user_id, role, status, can_edit_tasks, can_set_deadlines, can_invite_mentors)
    VALUES (v_room_id, v_app.applicant_id, 'member', 'active', FALSE, FALSE, FALSE)
    ON CONFLICT (room_id, user_id) DO NOTHING;
  END LOOP;

  RETURN v_room_id;
END;
$$ LANGUAGE plpgsql;

-- Atomic Accept Invite Function with Row Locking
CREATE OR REPLACE FUNCTION accept_invite(p_application_id UUID)
RETURNS JSONB AS $$
DECLARE
  v_app RECORD;
  v_req RECORD;
  v_accepted_count INT;
  v_room_id UUID;
BEGIN
  -- Select Application and lock team request row
  SELECT * INTO v_app FROM applications WHERE id = p_application_id;
  IF v_app IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found');
  END IF;

  IF v_app.status != 'selected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite is not in selected state');
  END IF;

  IF v_app.expires_at IS NOT NULL AND v_app.expires_at <= NOW() THEN
    UPDATE applications SET status = 'expired' WHERE id = p_application_id;
    RETURN jsonb_build_object('success', false, 'error', 'Invite has expired');
  END IF;

  -- Lock team request row
  SELECT * INTO v_req FROM team_requests WHERE id = v_app.request_id FOR UPDATE;
  
  -- Calculate accepted count dynamically
  SELECT COUNT(*) INTO v_accepted_count FROM applications WHERE request_id = v_req.id AND status = 'accepted';

  IF v_accepted_count >= v_req.headcount THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team is already full');
  END IF;

  -- Mark application as accepted
  UPDATE applications SET status = 'accepted', updated_at = NOW() WHERE id = p_application_id;
  v_accepted_count := v_accepted_count + 1;

  -- Check if team reached headcount or is closed
  IF v_accepted_count >= v_req.headcount THEN
    UPDATE team_requests SET status = 'full', updated_at = NOW() WHERE id = v_req.id;
    v_room_id := create_room_if_ready(v_req.id);
  ELSIF v_req.status = 'closed' THEN
    v_room_id := create_room_if_ready(v_req.id);
  END IF;

  RETURN jsonb_build_object('success', true, 'room_id', v_room_id);
END;
$$ LANGUAGE plpgsql;

-- Headcount Raise Function (Raise only)
CREATE OR REPLACE FUNCTION raise_headcount(p_request_id UUID, p_new_headcount INT)
RETURNS VOID AS $$
DECLARE
  v_current_headcount INT;
  v_lead_id UUID;
BEGIN
  IF p_new_headcount NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Headcount must be between 1 and 10';
  END IF;

  SELECT headcount, lead_id INTO v_current_headcount, v_lead_id
  FROM team_requests WHERE id = p_request_id FOR UPDATE;
  IF v_current_headcount IS NULL THEN
    RAISE EXCEPTION 'Request not found';
  END IF;
  IF v_lead_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the project lead can raise headcount';
  END IF;

  IF p_new_headcount <= v_current_headcount THEN
    RAISE EXCEPTION 'Headcount can only be raised, not reduced';
  END IF;

  UPDATE team_requests
  SET headcount = p_new_headcount,
      max_capacity = p_new_headcount,
      status = CASE WHEN status = 'full' THEN 'open' ELSE status END,
      updated_at = NOW()
  WHERE id = p_request_id;
END;
$$ LANGUAGE plpgsql;

-- Serialize creates/reopens per lead so the open-request limit cannot be
-- bypassed by concurrent inserts. The profile row is the per-lead lock.
CREATE OR REPLACE FUNCTION public.enforce_team_request_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_kind text;
  v_open_count integer;
BEGIN
  IF NEW.headcount NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Headcount must be between 1 and 10'
      USING ERRCODE = '23514', CONSTRAINT = 'team_requests_headcount_range';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.status <> 'open' OR (OLD.status = 'open' AND OLD.lead_id = NEW.lead_id) THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.status <> 'open' THEN
    RETURN NEW;
  END IF;

  SELECT kind::text INTO v_kind
  FROM public.profiles
  WHERE id = NEW.lead_id
  FOR UPDATE;

  IF v_kind IS DISTINCT FROM 'student' THEN
    RAISE EXCEPTION 'Only student leads can create open requests'
      USING ERRCODE = '23514', CONSTRAINT = 'team_requests_student_lead';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT count(*) INTO v_open_count
    FROM public.team_requests
    WHERE lead_id = NEW.lead_id AND status = 'open';
  ELSE
    SELECT count(*) INTO v_open_count
    FROM public.team_requests
    WHERE lead_id = NEW.lead_id AND status = 'open' AND id <> NEW.id;
  END IF;

  IF v_open_count >= 3 THEN
    RAISE EXCEPTION 'Maximum of 3 open team requests allowed'
      USING ERRCODE = '23514', CONSTRAINT = 'team_requests_max_three_open_per_lead';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER enforce_team_request_limits_insert
  BEFORE INSERT ON public.team_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_team_request_limits();
CREATE TRIGGER enforce_team_request_limits_update
  BEFORE UPDATE OF lead_id, status, headcount ON public.team_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_team_request_limits();

-- Close Request Function
CREATE OR REPLACE FUNCTION close_request(p_request_id UUID, p_lead_id UUID)
RETURNS VOID AS $$
DECLARE
  v_req RECORD;
BEGIN
  SELECT * INTO v_req FROM team_requests WHERE id = p_request_id AND lead_id = p_lead_id;
  IF v_req IS NULL THEN
    RAISE EXCEPTION 'Request not found or user is not lead';
  END IF;

  UPDATE team_requests SET status = 'closed', closed_at = NOW(), updated_at = NOW() WHERE id = p_request_id;
  PERFORM create_room_if_ready(p_request_id);
END;
$$ LANGUAGE plpgsql;

-- 6. Indexes Performance Optimization
CREATE INDEX idx_team_requests_status_created ON team_requests(status, created_at DESC);
CREATE INDEX idx_applications_request_status ON applications(request_id, status);
CREATE INDEX idx_messages_room_created ON messages(room_id, created_at DESC);
CREATE INDEX idx_tasks_room_status ON tasks(room_id, status);
CREATE INDEX idx_notifications_user_read ON notifications(user_id, is_read, created_at DESC);

-- ===== supabase/migrations/20261006000001_rls_policies.sql =====
-- PostgreSQL Migration for Row-Level Security (RLS) Policies
-- Spec Version 1 (Prompt 4)

-- 1. Security-Definer Helper Functions (with explicit search_path pinning)

-- Helper: Check if user is request lead
CREATE OR REPLACE FUNCTION is_request_lead(p_request_id UUID, p_user_id UUID)
RETURNS BOOLEAN
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM team_requests WHERE id = p_request_id AND lead_id = p_user_id
  );
END;
$$ LANGUAGE plpgsql;

-- Helper: Check if user can view a team request based on student eligibility filters & staff exclusion
CREATE OR REPLACE FUNCTION can_view_request(p_request_id UUID, p_user_id UUID)
RETURNS BOOLEAN
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_kind user_kind_enum;
  v_user_year INT;
  v_user_dept TEXT;
  v_user_gender gender_enum;
  v_req RECORD;
BEGIN
  SELECT kind, admission_year, department, gender
  INTO v_user_kind, v_user_year, v_user_dept, v_user_gender
  FROM profiles WHERE id = p_user_id;

  IF v_user_kind IS NULL OR v_user_kind = 'staff' THEN
    RETURN FALSE; -- Staff accounts CANNOT browse the requests feed
  END IF;

  SELECT * INTO v_req FROM team_requests WHERE id = p_request_id;
  IF v_req IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Year Filter Check
  IF array_length(v_req.filter_years, 1) > 0 THEN
    IF NOT (v_user_year = ANY(v_req.filter_years)) THEN
      RETURN FALSE;
    END IF;
  END IF;

  -- Department Filter Check
  IF array_length(v_req.filter_departments, 1) > 0 THEN
    IF NOT (v_user_dept = ANY(v_req.filter_departments)) THEN
      RETURN FALSE;
    END IF;
  END IF;

  -- Gender Filter Check
  IF array_length(v_req.filter_genders, 1) > 0 THEN
    -- 'other' and 'prefer_not_to_say' do NOT match requests with specific gender filters
    IF v_user_gender IN ('other', 'prefer_not_to_say') OR NOT (v_user_gender = ANY(v_req.filter_genders)) THEN
      RETURN FALSE;
    END IF;
  END IF;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

-- Helper: Check if user is an active member or lead in room
CREATE OR REPLACE FUNCTION is_room_member(p_room_id UUID, p_user_id UUID)
RETURNS BOOLEAN
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM room_members
    WHERE room_id = p_room_id
      AND user_id = p_user_id
      AND status = 'active'
  );
END;
$$ LANGUAGE plpgsql;

-- Helper: Check if user is an active mentor in room
CREATE OR REPLACE FUNCTION is_active_mentor(p_room_id UUID, p_user_id UUID)
RETURNS BOOLEAN
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM room_members
    WHERE room_id = p_room_id
      AND user_id = p_user_id
      AND role = 'mentor'
      AND status = 'active'
  );
END;
$$ LANGUAGE plpgsql;


-- 2. Table RLS Policies

-- Profiles Policies
CREATE POLICY profiles_select_self_or_public ON profiles
  FOR SELECT USING (auth.uid() = id OR is_deactivated = FALSE);

CREATE POLICY profiles_update_self ON profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id AND is_blocked = FALSE AND is_deactivated = FALSE)
  WITH CHECK (auth.uid() = id AND is_blocked = FALSE AND is_deactivated = FALSE);

-- App Roles Policies (STRICT READ ONLY FOR OWNER, USER INSERT/UPDATE DENIED)
CREATE POLICY app_roles_select_owner ON app_roles
  FOR SELECT USING (EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'owner'));

-- Team Requests Policies
CREATE POLICY team_requests_select_eligible ON team_requests
  FOR SELECT USING (can_view_request(id, auth.uid()) OR lead_id = auth.uid());

CREATE POLICY team_requests_insert_lead ON team_requests
  FOR INSERT WITH CHECK (
    auth.uid() = lead_id AND
    (SELECT kind FROM profiles WHERE id = auth.uid()) = 'student' AND
    (SELECT COUNT(*) FROM team_requests WHERE lead_id = auth.uid() AND status = 'open') < 3
  );

CREATE POLICY team_requests_update_lead ON team_requests
  FOR UPDATE USING (auth.uid() = lead_id);

-- Applications Policies
CREATE POLICY applications_select_applicant_or_lead ON applications
  FOR SELECT USING (
    applicant_id = auth.uid() OR
    is_request_lead(request_id, auth.uid())
  );

CREATE POLICY applications_insert_applicant ON applications
  FOR INSERT WITH CHECK (
    applicant_id = auth.uid() AND
    can_view_request(request_id, auth.uid()) AND
    NOT is_request_lead(request_id, auth.uid())
  );

CREATE POLICY applications_update_applicant_or_lead ON applications
  FOR UPDATE USING (
    applicant_id = auth.uid() OR
    is_request_lead(request_id, auth.uid())
  );

-- Application Files Policies
CREATE POLICY application_files_select_applicant_or_lead ON application_files
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM applications a
      WHERE a.id = application_id AND (
        a.applicant_id = auth.uid() OR
        is_request_lead(a.request_id, auth.uid())
      )
    )
  );

CREATE POLICY application_files_insert_applicant ON application_files
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM applications a
      WHERE a.id = application_id AND a.applicant_id = auth.uid()
    )
  );

-- Rooms Policies (Members & Mentors ONLY - Moderators & Owner DENIED)
CREATE POLICY rooms_select_members ON rooms
  FOR SELECT USING (is_room_member(id, auth.uid()) OR is_active_mentor(id, auth.uid()));

-- Room Members Policies
CREATE POLICY room_members_select_members ON room_members
  FOR SELECT USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));

-- Messages Policies (Members & Mentors ONLY - Moderators & Owner DENIED)
CREATE POLICY messages_select_members ON messages
  FOR SELECT USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));

CREATE POLICY messages_insert_members ON messages
  FOR INSERT WITH CHECK (is_room_member(room_id, auth.uid()) AND sender_id = auth.uid());

CREATE POLICY messages_update_own ON messages
  FOR UPDATE USING (sender_id = auth.uid() AND is_room_member(room_id, auth.uid()));

-- Tasks Policies
CREATE POLICY tasks_select_members ON tasks
  FOR SELECT USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));

CREATE POLICY tasks_insert_members ON tasks
  FOR INSERT WITH CHECK (is_room_member(room_id, auth.uid()));

CREATE POLICY tasks_update_members ON tasks
  FOR UPDATE USING (is_room_member(room_id, auth.uid()));

-- Room Files Policies
CREATE POLICY room_files_select_members ON room_files
  FOR SELECT USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));

CREATE POLICY room_files_insert_members ON room_files
  FOR INSERT WITH CHECK (is_room_member(room_id, auth.uid()) AND uploaded_by = auth.uid());

-- Notifications Policies
CREATE POLICY notifications_select_own ON notifications
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY notifications_insert_auth ON notifications
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY notifications_update_own ON notifications
  FOR UPDATE USING (user_id = auth.uid());

-- Push Subscriptions Policies
CREATE POLICY push_subscriptions_select_own ON push_subscriptions
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY push_subscriptions_insert_own ON push_subscriptions
  FOR INSERT WITH CHECK (user_id = auth.uid());

CREATE POLICY push_subscriptions_delete_own ON push_subscriptions
  FOR DELETE USING (user_id = auth.uid());

-- Reports Policies (Reporter or Assigned Moderator ONLY)
CREATE POLICY reports_select_reporter_or_mod ON reports
  FOR SELECT USING (
    reporter_id = auth.uid() OR
    EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'moderator')
  );

CREATE POLICY reports_insert_auth ON reports
  FOR INSERT WITH CHECK (reporter_id = auth.uid());

-- Report Snapshots Policies
CREATE POLICY report_snapshots_select_mod ON report_snapshots
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'moderator')
  );

-- Audit Log Policies (INSERT ONLY for users - UPDATE & DELETE DENIED)
CREATE POLICY audit_log_insert_auth ON audit_log
  FOR INSERT WITH CHECK (actor_id = auth.uid() OR actor_id IS NULL);

CREATE POLICY audit_log_select_owner ON audit_log
  FOR SELECT USING (EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'owner'));

-- ===== supabase/migrations/20261006000002_rooms_and_followup.sql =====
-- Migration 20261006000002: Rooms, Follow-up Requests, and File Retention
-- Prompt 10

-- 1. Add room_id to team_requests for follow-up requests linked to an existing room
ALTER TABLE team_requests ADD COLUMN IF NOT EXISTS room_id UUID REFERENCES rooms(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_team_requests_room_id ON team_requests(room_id);
CREATE INDEX IF NOT EXISTS idx_application_files_delete_after ON application_files(delete_after) WHERE delete_after IS NOT NULL;

-- 2. Enhanced create_room_if_ready function supporting follow-up requests and idempotent room creation
DROP FUNCTION IF EXISTS create_room_if_ready(UUID);
DROP FUNCTION IF EXISTS close_request(UUID, UUID);
DROP FUNCTION IF EXISTS accept_invite(UUID);

CREATE OR REPLACE FUNCTION create_room_if_ready(p_request_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.team_requests%ROWTYPE;
  v_room_id UUID;
  v_applicant_id UUID;
BEGIN
  SELECT * INTO v_request
  FROM public.team_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found';
  END IF;

  IF v_request.room_id IS NOT NULL THEN
    SELECT id INTO v_room_id
    FROM public.rooms
    WHERE id = v_request.room_id
    FOR UPDATE;
  END IF;

  IF v_room_id IS NULL THEN
    SELECT id INTO v_room_id
    FROM public.rooms
    WHERE request_id = p_request_id
    FOR UPDATE;
  END IF;

  IF v_room_id IS NULL THEN
    INSERT INTO public.rooms (name, request_id, lead_id)
    VALUES (v_request.title, v_request.id, v_request.lead_id)
    RETURNING id INTO v_room_id;
  ELSE
    UPDATE public.rooms
    SET lead_id = v_request.lead_id, updated_at = now()
    WHERE id = v_room_id AND lead_id <> v_request.lead_id;
  END IF;

  IF v_request.room_id IS DISTINCT FROM v_room_id THEN
    UPDATE public.team_requests
    SET room_id = v_room_id, updated_at = now()
    WHERE id = v_request.id;
  END IF;

  INSERT INTO public.room_members (
    room_id, user_id, role, status,
    can_edit_tasks, can_set_deadlines, can_invite_mentors
  )
  VALUES (v_room_id, v_request.lead_id, 'lead', 'active', true, true, true)
  ON CONFLICT (room_id, user_id) DO UPDATE
  SET role = 'lead',
      status = 'active',
      can_edit_tasks = true,
      can_set_deadlines = true,
      can_invite_mentors = true,
      removed_reason = NULL,
      updated_at = now();

  FOR v_applicant_id IN
    SELECT applicant_id
    FROM public.applications
    WHERE request_id = p_request_id
      AND status = 'accepted'
      AND applicant_id <> v_request.lead_id
  LOOP
    INSERT INTO public.room_members (
      room_id, user_id, role, status,
      can_edit_tasks, can_set_deadlines, can_invite_mentors
    )
    VALUES (v_room_id, v_applicant_id, 'member', 'active', false, false, false)
    ON CONFLICT (room_id, user_id) DO UPDATE
    SET status = 'active',
        removed_reason = NULL,
        updated_at = now();
  END LOOP;

  RETURN v_room_id;
END;
$$;

-- 3. Enhanced close_request function enforcing 30-day retention for unselected applicants' files
CREATE OR REPLACE FUNCTION close_request(p_request_id UUID, p_lead_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_req public.team_requests%ROWTYPE;
  v_room_id UUID;
  v_applicant_id UUID;
BEGIN
  SELECT * INTO v_req
  FROM public.team_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND OR v_req.lead_id <> p_lead_id THEN
    RAISE EXCEPTION 'Request not found or user is not lead';
  END IF;

  UPDATE public.team_requests
  SET status = 'closed',
      closed_at = now(),
      updated_at = now()
  WHERE id = p_request_id;

  FOR v_applicant_id IN
    UPDATE public.applications
    SET status = 'revoked', expires_at = NULL, updated_at = now()
    WHERE request_id = p_request_id AND status = 'selected'
    RETURNING applicant_id
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, link)
    VALUES (
      v_applicant_id,
      'invite_revoked',
      'Team Invitation Cancelled',
      'The project request has been closed and its pending invitation was cancelled.',
      '/requests/' || p_request_id::text
    );
  END LOOP;

  IF v_req.room_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.applications
    WHERE request_id = p_request_id AND status = 'accepted'
  ) THEN
    v_room_id := public.create_room_if_ready(p_request_id);
  END IF;

  UPDATE public.application_files
  SET delete_after = now() + interval '30 days'
  WHERE application_id IN (
    SELECT id
    FROM public.applications
    WHERE request_id = p_request_id AND status <> 'accepted'
  );

  RETURN v_room_id;
END;
$$;

-- 4. Enhanced accept_invite function with room addition and follow-up support
CREATE OR REPLACE FUNCTION accept_invite(p_application_id UUID)
RETURNS JSONB AS $$
DECLARE
  v_app RECORD;
  v_req RECORD;
  v_accepted_count INT;
  v_room_id UUID;
  v_member RECORD;
BEGIN
  -- Select Application
  SELECT * INTO v_app FROM applications WHERE id = p_application_id;
  IF v_app IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found');
  END IF;

  IF v_app.status != 'selected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite is not in selected state');
  END IF;

  IF v_app.expires_at IS NOT NULL AND v_app.expires_at <= NOW() THEN
    UPDATE applications SET status = 'expired' WHERE id = p_application_id;
    RETURN jsonb_build_object('success', false, 'error', 'Invite has expired');
  END IF;

  -- Lock team request row
  SELECT * INTO v_req FROM team_requests WHERE id = v_app.request_id FOR UPDATE;
  
  -- Calculate accepted count dynamically
  SELECT COUNT(*) INTO v_accepted_count FROM applications WHERE request_id = v_req.id AND status = 'accepted';

  IF v_accepted_count >= v_req.headcount THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team is already full');
  END IF;

  -- Mark application as accepted
  UPDATE applications SET status = 'accepted', updated_at = NOW() WHERE id = p_application_id;
  v_accepted_count := v_accepted_count + 1;

  -- Check if team reached headcount or is closed or is a follow-up
  IF v_accepted_count >= v_req.headcount THEN
    UPDATE team_requests SET status = 'full', updated_at = NOW() WHERE id = v_req.id;
    v_room_id := create_room_if_ready(v_req.id);
  ELSIF v_req.status = 'closed' OR v_req.room_id IS NOT NULL THEN
    v_room_id := create_room_if_ready(v_req.id);
  END IF;

  -- If room exists, ensure member is added to room_members immediately
  IF v_room_id IS NOT NULL THEN
    INSERT INTO room_members (room_id, user_id, role, status, can_edit_tasks, can_set_deadlines, can_invite_mentors)
    VALUES (v_room_id, v_app.applicant_id, 'member', 'active', FALSE, FALSE, FALSE)
    ON CONFLICT (room_id, user_id) DO NOTHING;

    -- If follow-up request, notify existing room members
    IF v_req.room_id IS NOT NULL THEN
      FOR v_member IN SELECT user_id FROM room_members WHERE room_id = v_room_id AND user_id != v_app.applicant_id LOOP
        INSERT INTO notifications (user_id, type, title, body, link)
        VALUES (
          v_member.user_id,
          'room_member_joined',
          'New Team Member Joined!',
          'A new teammate has joined your project room from a follow-up request.',
          '/rooms/' || v_room_id
        );
      END LOOP;
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true, 'room_id', v_room_id);
END;
$$ LANGUAGE plpgsql;

-- ===== supabase/migrations/20261006000003_room_permissions_and_swaps.sql =====
-- Migration 20261006000003: Room Permissions, Lead Swap, and Member Removal
-- Prompt 12 (Spec F7, Invariants 6 and 8)

-- 1. RLS Policies for room_events
CREATE POLICY room_events_select_members ON room_events
  FOR SELECT USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));

CREATE POLICY room_events_insert_members ON room_events
  FOR INSERT WITH CHECK (is_room_member(room_id, auth.uid()) AND actor_id = auth.uid());

-- 2. RLS Policies for lead_transfers
CREATE POLICY lead_transfers_select_participants ON lead_transfers
  FOR SELECT USING (auth.uid() = current_lead_id OR auth.uid() = target_lead_id);

CREATE POLICY lead_transfers_insert_participants ON lead_transfers
  FOR INSERT WITH CHECK (auth.uid() = current_lead_id OR auth.uid() = target_lead_id);

CREATE POLICY lead_transfers_update_participants ON lead_transfers
  FOR UPDATE USING (auth.uid() = current_lead_id OR auth.uid() = target_lead_id);

-- 3. Atomic Stored Procedure: execute_lead_swap
-- Moves room leadership, request leadership, applicants and waitlist atomically.
CREATE OR REPLACE FUNCTION execute_lead_swap(
  p_transfer_id UUID,
  p_responder_id UUID,
  p_accept BOOLEAN
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_transfer RECORD;
  v_room RECORD;
  v_new_lead_profile RECORD;
  v_req RECORD;
BEGIN
  -- 1. Lock and fetch transfer
  SELECT * INTO v_transfer FROM lead_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF v_transfer IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Lead transfer request not found');
  END IF;

  IF v_transfer.status NOT IN ('applied', 'selected') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Lead transfer request is no longer pending');
  END IF;

  -- 2. Verify responder authorization based on flow
  -- Flow A: Lead offered (status = 'selected') -> target must respond
  -- Flow B: Teammate requested (status = 'applied') -> current lead must respond
  IF v_transfer.status = 'selected' AND v_transfer.target_lead_id != p_responder_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the invited member can accept or decline this offer');
  END IF;

  IF v_transfer.status = 'applied' AND v_transfer.current_lead_id != p_responder_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the current lead can approve or reject this request');
  END IF;

  -- 3. Handle Rejection / Decline
  IF NOT p_accept THEN
    UPDATE lead_transfers SET status = 'rejected' WHERE id = p_transfer_id;

    INSERT INTO room_events (room_id, actor_id, event_type, metadata)
    VALUES (
      v_transfer.room_id,
      p_responder_id,
      'lead_swap_declined',
      jsonb_build_object(
        'transfer_id', p_transfer_id,
        'current_lead_id', v_transfer.current_lead_id,
        'target_lead_id', v_transfer.target_lead_id
      )
    );

    RETURN jsonb_build_object('success', true, 'status', 'rejected');
  END IF;

  -- 4. Verify candidate eligibility
  SELECT * INTO v_new_lead_profile FROM profiles WHERE id = v_transfer.target_lead_id;
  IF v_new_lead_profile IS NULL OR v_new_lead_profile.is_blocked THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target user is blocked or invalid');
  END IF;

  -- Both must still be active members in the room
  IF NOT EXISTS (SELECT 1 FROM room_members WHERE room_id = v_transfer.room_id AND user_id = v_transfer.current_lead_id AND status = 'active') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Current lead is no longer active in this room');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM room_members WHERE room_id = v_transfer.room_id AND user_id = v_transfer.target_lead_id AND status = 'active') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target lead is no longer active in this room');
  END IF;

  -- 5. Atomic Swap Execution
  -- A. Update room lead_id
  UPDATE rooms SET lead_id = v_transfer.target_lead_id, updated_at = NOW() WHERE id = v_transfer.room_id;

  -- B. Update team_requests lead_id for the initial request and any follow-up requests linked to this room
  UPDATE team_requests
  SET lead_id = v_transfer.target_lead_id, updated_at = NOW()
  WHERE room_id = v_transfer.room_id OR id = (SELECT request_id FROM rooms WHERE id = v_transfer.room_id);

  -- C. Update room_members roles and permissions
  -- Previous lead becomes regular member
  UPDATE room_members
  SET role = 'member',
      can_edit_tasks = TRUE,
      can_set_deadlines = FALSE,
      can_invite_mentors = FALSE,
      updated_at = NOW()
  WHERE room_id = v_transfer.room_id AND user_id = v_transfer.current_lead_id;

  -- New lead becomes lead with full permissions
  UPDATE room_members
  SET role = 'lead',
      can_edit_tasks = TRUE,
      can_set_deadlines = TRUE,
      can_invite_mentors = TRUE,
      updated_at = NOW()
  WHERE room_id = v_transfer.room_id AND user_id = v_transfer.target_lead_id;

  -- D. Update transfer status
  UPDATE lead_transfers SET status = 'accepted' WHERE id = p_transfer_id;

  -- E. Post to room_events visible to all room members
  INSERT INTO room_events (room_id, actor_id, event_type, metadata)
  VALUES (
    v_transfer.room_id,
    p_responder_id,
    'lead_swapped',
    jsonb_build_object(
      'transfer_id', p_transfer_id,
      'old_lead_id', v_transfer.current_lead_id,
      'new_lead_id', v_transfer.target_lead_id
    )
  );

  -- F. Write audit log entry (IDs only)
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    p_responder_id,
    'room.lead_swapped',
    v_transfer.room_id::text,
    jsonb_build_object(
      'old_lead_id', v_transfer.current_lead_id,
      'new_lead_id', v_transfer.target_lead_id,
      'transfer_id', p_transfer_id
    )
  );

  RETURN jsonb_build_object('success', true, 'status', 'accepted', 'new_lead_id', v_transfer.target_lead_id);
END;
$$ LANGUAGE plpgsql;

-- 4. Atomic Stored Procedure: remove_room_member
-- Invariant 8: Removal needs a written reason (minimum length 10 chars) visible to all members.
-- Realtime and RLS access revoked immediately. Messages and files remain attributed.
CREATE OR REPLACE FUNCTION remove_room_member(
  p_room_id UUID,
  p_lead_id UUID,
  p_target_user_id UUID,
  p_reason TEXT
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room RECORD;
  v_trimmed_reason TEXT;
BEGIN
  -- 1. Verify caller is current lead of the room
  SELECT * INTO v_room FROM rooms WHERE id = p_room_id;
  IF v_room IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Room not found');
  END IF;

  IF v_room.lead_id != p_lead_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the project lead can remove team members');
  END IF;

  -- Cannot remove self (lead must swap leadership or leave room)
  IF p_target_user_id = p_lead_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'The project lead cannot be removed. Transfer leadership first.');
  END IF;

  -- 2. Validate written reason (minimum 10 characters)
  v_trimmed_reason := trim(p_reason);
  IF v_trimmed_reason IS NULL OR length(v_trimmed_reason) < 10 THEN
    RETURN jsonb_build_object('success', false, 'error', 'A written reason of at least 10 characters is required for member removal');
  END IF;

  -- 3. Verify target user is an active member
  IF NOT EXISTS (SELECT 1 FROM room_members WHERE room_id = p_room_id AND user_id = p_target_user_id AND status = 'active') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target user is not an active member of this room');
  END IF;

  -- 4. Update member status to removed with reason
  UPDATE room_members
  SET status = 'removed',
      removed_reason = v_trimmed_reason,
      updated_at = NOW()
  WHERE room_id = p_room_id AND user_id = p_target_user_id;

  -- 5. Post to room_events feed visible to all members
  INSERT INTO room_events (room_id, actor_id, event_type, metadata)
  VALUES (
    p_room_id,
    p_lead_id,
    'member_removed',
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'reason', v_trimmed_reason
    )
  );

  -- 6. Notify removed member
  INSERT INTO notifications (user_id, type, title, body, link)
  VALUES (
    p_target_user_id,
    'room_member_removed',
    'Removed from Project Room',
    'You have been removed from the project room: ' || substring(v_trimmed_reason from 1 for 60),
    '/rooms'
  );

  -- 7. Audit log (IDs only, no sensitive content)
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    p_lead_id,
    'room.member_removed',
    p_room_id::text,
    jsonb_build_object(
      'target_user_id', p_target_user_id
    )
  );

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql;

-- 5. Atomic Stored Procedure: leave_room ("Delete room" for member)
CREATE OR REPLACE FUNCTION leave_room(
  p_room_id UUID,
  p_user_id UUID
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room RECORD;
  v_other_active_count INT;
BEGIN
  SELECT * INTO v_room FROM rooms WHERE id = p_room_id;
  IF v_room IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Room not found');
  END IF;

  -- Check if user is active member
  IF NOT EXISTS (SELECT 1 FROM room_members WHERE room_id = p_room_id AND user_id = p_user_id AND status = 'active') THEN
    RETURN jsonb_build_object('success', false, 'error', 'User is not an active member of this room');
  END IF;

  -- If user is the lead, they must transfer leadership if others remain
  IF v_room.lead_id = p_user_id THEN
    SELECT COUNT(*) INTO v_other_active_count
    FROM room_members
    WHERE room_id = p_room_id AND user_id != p_user_id AND status = 'active' AND role != 'mentor';

    IF v_other_active_count > 0 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Project lead must transfer leadership to another member before leaving');
    END IF;
  END IF;

  -- Update status to left
  UPDATE room_members
  SET status = 'left',
      updated_at = NOW()
  WHERE room_id = p_room_id AND user_id = p_user_id;

  -- Log event
  INSERT INTO room_events (room_id, actor_id, event_type, metadata)
  VALUES (
    p_room_id,
    p_user_id,
    'member_left',
    jsonb_build_object('user_id', p_user_id)
  );

  -- Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    p_user_id,
    'room.member_left',
    p_room_id::text,
    jsonb_build_object('user_id', p_user_id)
  );

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql;

-- 6. Atomic Stored Procedure: re_add_room_member
-- Invariant: Lead (or member with can_invite_mentors) can re-add only someone who previously accepted, never a blocked user.
CREATE OR REPLACE FUNCTION re_add_room_member(
  p_room_id UUID,
  p_actor_id UUID,
  p_target_user_id UUID
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room RECORD;
  v_actor_member RECORD;
  v_target_profile RECORD;
  v_had_accepted BOOLEAN;
BEGIN
  -- 1. Check room exists
  SELECT * INTO v_room FROM rooms WHERE id = p_room_id;
  IF v_room IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Room not found');
  END IF;

  -- 2. Verify actor permissions (must be lead OR have can_invite_mentors)
  SELECT * INTO v_actor_member FROM room_members WHERE room_id = p_room_id AND user_id = p_actor_id AND status = 'active';
  IF v_actor_member IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Actor is not an active member of this room');
  END IF;

  IF v_room.lead_id != p_actor_id AND NOT v_actor_member.can_invite_mentors THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: must be lead or have re-add permission');
  END IF;

  -- 3. Verify target user is NOT blocked
  SELECT * INTO v_target_profile FROM profiles WHERE id = p_target_user_id;
  IF v_target_profile IS NULL OR v_target_profile.is_blocked THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target user is blocked or does not exist');
  END IF;

  -- 4. Invariant: Re-adding someone who never accepted is refused.
  -- Check if user previously was in room_members OR had an accepted application for a request linked to this room
  SELECT EXISTS (
    SELECT 1 FROM room_members
    WHERE room_id = p_room_id AND user_id = p_target_user_id
  ) OR EXISTS (
    SELECT 1 FROM applications a
    JOIN team_requests tr ON tr.id = a.request_id
    WHERE (tr.room_id = p_room_id OR tr.id = v_room.request_id)
      AND a.applicant_id = p_target_user_id
      AND a.status = 'accepted'
  ) INTO v_had_accepted;

  IF NOT v_had_accepted THEN
    RETURN jsonb_build_object('success', false, 'error', 'Re-adding someone who never accepted an invitation is refused');
  END IF;

  -- 5. Restore member to active status
  INSERT INTO room_members (room_id, user_id, role, status, can_edit_tasks, can_set_deadlines, can_invite_mentors, removed_reason)
  VALUES (p_room_id, p_target_user_id, 'member', 'active', FALSE, FALSE, FALSE, NULL)
  ON CONFLICT (room_id, user_id)
  DO UPDATE SET
    status = 'active',
    role = 'member',
    removed_reason = NULL,
    updated_at = NOW();

  -- 6. Log event
  INSERT INTO room_events (room_id, actor_id, event_type, metadata)
  VALUES (
    p_room_id,
    p_actor_id,
    'member_readded',
    jsonb_build_object('user_id', p_target_user_id, 'readded_by', p_actor_id)
  );

  -- 7. Notify target user
  INSERT INTO notifications (user_id, type, title, body, link)
  VALUES (
    p_target_user_id,
    'room_member_readded',
    'Re-added to Project Room',
    'You have been re-added to your project room.',
    '/rooms/' || p_room_id
  );

  -- 8. Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    p_actor_id,
    'room.member_readded',
    p_room_id::text,
    jsonb_build_object('target_user_id', p_target_user_id)
  );

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql;

-- 7. Atomic Stored Procedure: update_member_permissions
CREATE OR REPLACE FUNCTION update_member_permissions(
  p_room_id UUID,
  p_lead_id UUID,
  p_target_user_id UUID,
  p_can_edit_tasks BOOLEAN,
  p_can_set_deadlines BOOLEAN,
  p_can_invite_mentors BOOLEAN
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room RECORD;
  v_target_member RECORD;
BEGIN
  -- Verify caller is lead
  SELECT * INTO v_room FROM rooms WHERE id = p_room_id;
  IF v_room IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Room not found');
  END IF;

  IF v_room.lead_id != p_lead_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the project lead can update member permissions');
  END IF;

  -- Target cannot be the lead
  IF p_target_user_id = p_lead_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Lead permissions cannot be modified directly');
  END IF;

  -- Target must be active member
  SELECT * INTO v_target_member FROM room_members WHERE room_id = p_room_id AND user_id = p_target_user_id AND status = 'active';
  IF v_target_member IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target member not found or is not active');
  END IF;

  -- Mentors cannot have permissions modified through this function
  IF v_target_member.role = 'mentor' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mentor permissions cannot be configured');
  END IF;

  -- Update permissions
  UPDATE room_members
  SET can_edit_tasks = p_can_edit_tasks,
      can_set_deadlines = p_can_set_deadlines,
      can_invite_mentors = p_can_invite_mentors,
      updated_at = NOW()
  WHERE room_id = p_room_id AND user_id = p_target_user_id;

  -- Log event
  INSERT INTO room_events (room_id, actor_id, event_type, metadata)
  VALUES (
    p_room_id,
    p_lead_id,
    'permissions_updated',
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'can_edit_tasks', p_can_edit_tasks,
      'can_set_deadlines', p_can_set_deadlines,
      'can_invite_mentors', p_can_invite_mentors
    )
  );

  -- Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    p_lead_id,
    'room.permissions_updated',
    p_room_id::text,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'can_edit_tasks', p_can_edit_tasks,
      'can_set_deadlines', p_can_set_deadlines,
      'can_invite_mentors', p_can_invite_mentors
    )
  );

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql;

-- ===== supabase/migrations/20261006000004_mentor_invites_and_staff_console.sql =====
-- Migration 20261006000004: Mentors and Staff Console
-- Prompt 13 (Spec F12, Invariant 4, APP_LIMITS.maxPendingMentorInvitesPerStaff = 10)

-- 1. Enhance mentor_invites table
ALTER TABLE mentor_invites ADD COLUMN IF NOT EXISTS room_id UUID REFERENCES rooms(id) ON DELETE CASCADE;
ALTER TABLE mentor_invites ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE mentor_invites ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_mentor_invites_staff_status ON mentor_invites(staff_id, status);
CREATE INDEX IF NOT EXISTS idx_mentor_invites_expires_at ON mentor_invites(expires_at) WHERE status = 'selected';
CREATE INDEX IF NOT EXISTS idx_mentor_invites_room_id ON mentor_invites(room_id);

-- 2. RLS Policies for mentor_invites
CREATE POLICY mentor_invites_select_staff_or_team ON mentor_invites
  FOR SELECT USING (
    auth.uid() = staff_id OR
    auth.uid() = invited_by OR
    is_request_lead(request_id, auth.uid()) OR
    (room_id IS NOT NULL AND (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid())))
  );

CREATE POLICY mentor_invites_insert_lead_or_permitted ON mentor_invites
  FOR INSERT WITH CHECK (
    auth.uid() = invited_by AND
    (SELECT kind FROM profiles WHERE id = staff_id) = 'staff'
  );

CREATE POLICY mentor_invites_update_staff_or_lead ON mentor_invites
  FOR UPDATE USING (
    auth.uid() = staff_id OR auth.uid() = invited_by
  );

-- 3. Atomic Stored Procedure: invite_staff_mentor
-- Enforces: caller permission, staff kind check, active mentor check, and MAX 10 PENDING INVITES limit.
CREATE OR REPLACE FUNCTION invite_staff_mentor(
  p_room_id UUID,
  p_inviter_id UUID,
  p_staff_id UUID,
  p_expires_at TIMESTAMPTZ,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room RECORD;
  v_inviter_member RECORD;
  v_staff_profile RECORD;
  v_pending_count INT;
  v_invite_id UUID;
  v_request_title TEXT;
BEGIN
  -- 1. Check room exists
  SELECT * INTO v_room FROM rooms WHERE id = p_room_id;
  IF v_room IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Project room not found');
  END IF;

  -- 2. Check inviter permission (must be lead OR have can_invite_mentors)
  IF v_room.lead_id != p_inviter_id THEN
    SELECT * INTO v_inviter_member FROM room_members
    WHERE room_id = p_room_id AND user_id = p_inviter_id AND status = 'active';

    IF v_inviter_member IS NULL OR NOT v_inviter_member.can_invite_mentors THEN
      RETURN jsonb_build_object('success', false, 'error', 'Permission denied: must be team lead or have mentor invite permission');
    END IF;
  END IF;

  -- 3. Verify target is a valid, active staff member
  SELECT * INTO v_staff_profile FROM profiles WHERE id = p_staff_id;
  IF v_staff_profile IS NULL OR v_staff_profile.kind != 'staff' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target user is not a staff member');
  END IF;

  IF v_staff_profile.is_blocked OR v_staff_profile.is_deactivated THEN
    RETURN jsonb_build_object('success', false, 'error', 'This staff member is currently inactive or restricted');
  END IF;

  -- 4. Check if already an active mentor in this room
  IF EXISTS (
    SELECT 1 FROM room_members
    WHERE room_id = p_room_id AND user_id = p_staff_id AND role = 'mentor' AND status = 'active'
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Staff member is already an active mentor in this room');
  END IF;

  -- 5. Check if already has a pending invite for this room
  IF EXISTS (
    SELECT 1 FROM mentor_invites
    WHERE (room_id = p_room_id OR request_id = v_room.request_id)
      AND staff_id = p_staff_id
      AND status = 'selected'
      AND expires_at > NOW()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'A pending invitation has already been sent to this staff member');
  END IF;

  -- 6. SERVER-ENFORCED LIMIT: At most 10 pending invites per staff member
  -- (Prompt 13 requirement 3 / APP_LIMITS.maxPendingMentorInvitesPerStaff = 10)
  SELECT COUNT(*) INTO v_pending_count
  FROM mentor_invites
  WHERE staff_id = p_staff_id
    AND status = 'selected'
    AND expires_at > NOW();

  IF v_pending_count >= 10 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'This staff member already has the maximum of 10 pending mentor invitations. Please choose another staff member.'
    );
  END IF;

  -- 7. Validate expiration timestamp
  IF p_expires_at <= NOW() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation expiry must be in the future');
  END IF;

  -- 8. Create mentor invitation
  INSERT INTO mentor_invites (
    request_id,
    room_id,
    staff_id,
    invited_by,
    status,
    expires_at,
    note
  )
  VALUES (
    v_room.request_id,
    p_room_id,
    p_staff_id,
    p_inviter_id,
    'selected',
    p_expires_at,
    p_note
  )
  RETURNING id INTO v_invite_id;

  -- Fetch project title for notification
  SELECT title INTO v_request_title FROM team_requests WHERE id = v_room.request_id;
  IF v_request_title IS NULL THEN
    v_request_title := 'Project Room';
  END IF;

  -- 9. Send in-app notification to staff member
  INSERT INTO notifications (user_id, type, title, body, link)
  VALUES (
    p_staff_id,
    'mentor_invite_received',
    'New Project Mentor Invitation',
    'You have been invited to mentor team "' || v_request_title || '". Review in your Staff Mentor Console.',
    '/staff/mentor-inbox'
  );

  -- 10. Write audit log (IDs only)
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    p_inviter_id,
    'mentor.invite_sent',
    p_room_id::text,
    jsonb_build_object(
      'invite_id', v_invite_id,
      'staff_id', p_staff_id,
      'room_id', p_room_id,
      'expires_at', p_expires_at
    )
  );

  RETURN jsonb_build_object('success', true, 'invite_id', v_invite_id);
END;
$$ LANGUAGE plpgsql;

-- 4. Atomic Stored Procedure: respond_to_mentor_invite
-- Staff member accepts or rejects mentor invite.
-- When accepted: joins room as role 'mentor', does NOT increase headcount, and CANNOT become lead.
CREATE OR REPLACE FUNCTION respond_to_mentor_invite(
  p_invite_id UUID,
  p_staff_id UUID,
  p_accept BOOLEAN
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invite RECORD;
  v_room_id UUID;
  v_request_title TEXT;
  v_staff_name TEXT;
  v_member RECORD;
BEGIN
  -- 1. Lock and fetch invite
  SELECT * INTO v_invite FROM mentor_invites WHERE id = p_invite_id FOR UPDATE;
  IF v_invite IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mentor invitation not found');
  END IF;

  IF v_invite.staff_id != p_staff_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: This invitation is not addressed to you');
  END IF;

  IF v_invite.status != 'selected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This invitation is no longer pending (status: ' || v_invite.status || ')');
  END IF;

  -- 2. Check if expired
  IF v_invite.expires_at <= NOW() THEN
    UPDATE mentor_invites SET status = 'expired', updated_at = NOW() WHERE id = p_invite_id;

    -- Notify inviter
    INSERT INTO notifications (user_id, type, title, body, link)
    VALUES (
      v_invite.invited_by,
      'mentor_invite_expired',
      'Mentor Invitation Expired',
      'Your mentor invitation to staff member has expired without response.',
      '/rooms/' || COALESCE(v_invite.room_id::text, '')
    );

    RETURN jsonb_build_object('success', false, 'error', 'This mentor invitation has expired');
  END IF;

  -- Resolve room_id
  IF v_invite.room_id IS NOT NULL THEN
    v_room_id := v_invite.room_id;
  ELSE
    SELECT id INTO v_room_id FROM rooms WHERE request_id = v_invite.request_id;
  END IF;

  SELECT display_name INTO v_staff_name FROM profiles WHERE id = p_staff_id;
  SELECT title INTO v_request_title FROM team_requests WHERE id = v_invite.request_id;

  -- 3. Handle Rejection
  IF NOT p_accept THEN
    UPDATE mentor_invites SET status = 'rejected', updated_at = NOW() WHERE id = p_invite_id;

    -- Notify inviter
    INSERT INTO notifications (user_id, type, title, body, link)
    VALUES (
      v_invite.invited_by,
      'mentor_invite_declined',
      'Mentor Invitation Declined',
      v_staff_name || ' declined the invitation to mentor "' || COALESCE(v_request_title, 'your team') || '".',
      '/rooms/' || COALESCE(v_room_id::text, '')
    );

    -- Audit log
    INSERT INTO audit_log (actor_id, action, target, metadata)
    VALUES (
      p_staff_id,
      'mentor.invite_declined',
      p_invite_id::text,
      jsonb_build_object('room_id', v_room_id, 'staff_id', p_staff_id)
    );

    RETURN jsonb_build_object('success', true, 'status', 'rejected');
  END IF;

  -- 4. Handle Acceptance
  UPDATE mentor_invites SET status = 'accepted', updated_at = NOW() WHERE id = p_invite_id;

  -- Add to room_members as role 'mentor' with active status and no lead/creation permissions
  IF v_room_id IS NOT NULL THEN
    INSERT INTO room_members (
      room_id,
      user_id,
      role,
      status,
      can_edit_tasks,
      can_set_deadlines,
      can_invite_mentors
    )
    VALUES (
      v_room_id,
      p_staff_id,
      'mentor',
      'active',
      FALSE,
      FALSE,
      FALSE
    )
    ON CONFLICT (room_id, user_id)
    DO UPDATE SET
      role = 'mentor',
      status = 'active',
      can_edit_tasks = FALSE,
      can_set_deadlines = FALSE,
      can_invite_mentors = FALSE,
      updated_at = NOW();

    -- Post to room_events
    INSERT INTO room_events (room_id, actor_id, event_type, metadata)
    VALUES (
      v_room_id,
      p_staff_id,
      'mentor_joined',
      jsonb_build_object(
        'staff_id', p_staff_id,
        'staff_name', v_staff_name
      )
    );

    -- Notify team members
    FOR v_member IN SELECT user_id FROM room_members WHERE room_id = v_room_id AND user_id != p_staff_id LOOP
      INSERT INTO notifications (user_id, type, title, body, link)
      VALUES (
        v_member.user_id,
        'mentor_joined_team',
        'Staff Mentor Joined Room!',
        v_staff_name || ' has joined as your project mentor.',
        '/rooms/' || v_room_id
      );
    END LOOP;
  END IF;

  -- Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    p_staff_id,
    'mentor.invite_accepted',
    p_invite_id::text,
    jsonb_build_object('room_id', v_room_id, 'staff_id', p_staff_id)
  );

  RETURN jsonb_build_object('success', true, 'status', 'accepted', 'room_id', v_room_id);
END;
$$ LANGUAGE plpgsql;

-- 5. Atomic Stored Procedure: expire_stale_mentor_invites
-- Auto-rejects expired mentor invites and notifies inviters. Idempotent & time-travel testable.
CREATE OR REPLACE FUNCTION expire_stale_mentor_invites(
  p_current_time TIMESTAMPTZ DEFAULT NOW()
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invite RECORD;
  v_staff_name TEXT;
  v_expired_count INT := 0;
  v_expired_ids UUID[] := '{}';
BEGIN
  FOR v_invite IN
    SELECT mi.*, p.display_name AS staff_name
    FROM mentor_invites mi
    JOIN profiles p ON p.id = mi.staff_id
    WHERE mi.status = 'selected'
      AND mi.expires_at <= p_current_time
  LOOP
    -- Mark as expired
    UPDATE mentor_invites SET status = 'expired', updated_at = NOW() WHERE id = v_invite.id;

    -- Notify inviter
    INSERT INTO notifications (user_id, type, title, body, link)
    VALUES (
      v_invite.invited_by,
      'mentor_invite_expired',
      'Mentor Invitation Expired',
      'Your mentor invitation to ' || v_invite.staff_name || ' has expired without response.',
      '/rooms/' || COALESCE(v_invite.room_id::text, '')
    );

    v_expired_count := v_expired_count + 1;
    v_expired_ids := array_append(v_expired_ids, v_invite.id);
  END LOOP;

  -- Audit log
  IF v_expired_count > 0 THEN
    INSERT INTO audit_log (actor_id, action, target, metadata)
    VALUES (
      NULL,
      'mentor_invites.expired_cleanup',
      'mentor_invites',
      jsonb_build_object(
        'expired_count', v_expired_count,
        'expired_ids', v_expired_ids,
        'executed_at', p_current_time
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'expired_count', v_expired_count,
    'expired_ids', v_expired_ids
  );
END;
$$ LANGUAGE plpgsql;

-- ===== supabase/migrations/20261006000005_moderation_and_appeals.sql =====
-- 20261006000005_moderation_and_appeals.sql
-- Migration for Prompt 17: Moderation, appeals, justifications, and owner console

-- 1. Justifications RLS Policies
CREATE POLICY justifications_select ON justifications
  FOR SELECT USING (
    accused_id = auth.uid() OR
    EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'moderator')
  );

CREATE POLICY justifications_insert_mod ON justifications
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'moderator')
  );

CREATE POLICY justifications_update_accused ON justifications
  FOR UPDATE USING (
    accused_id = auth.uid() AND deadline > NOW()
  );

-- 2. Appeals RLS Policies
CREATE POLICY appeals_select ON appeals
  FOR SELECT USING (
    appellant_id = auth.uid() OR
    EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'moderator')
  );

CREATE POLICY appeals_insert_appellant ON appeals
  FOR INSERT WITH CHECK (
    appellant_id = auth.uid()
  );

CREATE POLICY appeals_update_mod ON appeals
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM app_roles WHERE user_id = auth.uid() AND role = 'moderator')
  );

-- 3. Stored Functions for Moderation & Appeals Flow

-- Create Report with Snapshot (Rate limited to 5 per day)
CREATE OR REPLACE FUNCTION create_report_with_snapshot(
  p_target_type TEXT,
  p_target_id UUID,
  p_reason TEXT,
  p_snapshot_data JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_report_id UUID;
  v_today_reports_count INT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to report.';
  END IF;

  -- Enforce 5 reports per user per day limit
  SELECT COUNT(*) INTO v_today_reports_count
  FROM reports
  WHERE reporter_id = v_user_id
    AND created_at >= (NOW() - INTERVAL '24 hours');

  IF v_today_reports_count >= 5 THEN
    RAISE EXCEPTION 'Report limit reached (maximum 5 reports per day).';
  END IF;

  -- Insert report
  INSERT INTO reports (
    reporter_id,
    target_type,
    target_id,
    reason,
    status
  ) VALUES (
    v_user_id,
    p_target_type,
    p_target_id,
    p_reason,
    'pending'
  ) RETURNING id INTO v_report_id;

  -- Insert snapshot data (immutable capture)
  INSERT INTO report_snapshots (
    report_id,
    snapshot_data
  ) VALUES (
    v_report_id,
    p_snapshot_data
  );

  -- Audit log (IDs only)
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    v_user_id,
    'report_created',
    'report:' || v_report_id::text,
    jsonb_build_object('target_type', p_target_type, 'target_id', p_target_id)
  );

  RETURN v_report_id;
END;
$$;

-- Request Justification from Accused
CREATE OR REPLACE FUNCTION request_report_justification(
  p_report_id UUID,
  p_accused_id UUID,
  p_deadline_hours INT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mod_id UUID;
  v_justification_id UUID;
  v_deadline TIMESTAMPTZ;
BEGIN
  v_mod_id := auth.uid();
  IF NOT EXISTS (SELECT 1 FROM app_roles WHERE user_id = v_mod_id AND role = 'moderator') THEN
    RAISE EXCEPTION 'Unauthorized: Only moderators can request justification.';
  END IF;

  IF p_deadline_hours < 24 OR p_deadline_hours > 168 THEN
    RAISE EXCEPTION 'Deadline must be between 24 and 168 hours.';
  END IF;

  v_deadline := NOW() + (p_deadline_hours || ' hours')::INTERVAL;

  -- Update report status & assign moderator
  UPDATE reports
  SET status = 'under_review',
      assigned_moderator_id = v_mod_id,
      updated_at = NOW()
  WHERE id = p_report_id;

  -- Insert justification request
  INSERT INTO justifications (
    report_id,
    accused_id,
    deadline
  ) VALUES (
    p_report_id,
    p_accused_id,
    v_deadline
  ) RETURNING id INTO v_justification_id;

  -- Notify accused in inbox
  INSERT INTO notifications (
    user_id,
    type,
    title,
    body,
    link
  ) VALUES (
    p_accused_id,
    'system_announcement',
    'Action Required: Response requested regarding a report',
    'A moderator has requested a response to a reported item. Please submit your justification before the deadline.',
    '/blocked'
  );

  -- Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    v_mod_id,
    'justification_requested',
    'report:' || p_report_id::text,
    jsonb_build_object('accused_id', p_accused_id, 'deadline_hours', p_deadline_hours)
  );

  RETURN v_justification_id;
END;
$$;

-- Submit Justification by Accused
CREATE OR REPLACE FUNCTION submit_report_justification(
  p_justification_id UUID,
  p_content TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_deadline TIMESTAMPTZ;
  v_report_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT deadline, report_id INTO v_deadline, v_report_id
  FROM justifications
  WHERE id = p_justification_id AND accused_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Justification request not found or unauthorized.';
  END IF;

  IF NOW() > v_deadline THEN
    RAISE EXCEPTION 'The deadline to submit a justification has passed.';
  END IF;

  UPDATE justifications
  SET content = p_content
  WHERE id = p_justification_id;

  -- Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    v_user_id,
    'justification_submitted',
    'justification:' || p_justification_id::text,
    jsonb_build_object('report_id', v_report_id)
  );
END;
$$;

-- Permanently Block User
CREATE OR REPLACE FUNCTION block_user_from_report(
  p_report_id UUID,
  p_accused_id UUID,
  p_reason TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mod_id UUID;
BEGIN
  v_mod_id := auth.uid();
  IF NOT EXISTS (SELECT 1 FROM app_roles WHERE user_id = v_mod_id AND role = 'moderator') THEN
    RAISE EXCEPTION 'Unauthorized: Only moderators can block users.';
  END IF;

  -- Update accused profile
  UPDATE profiles
  SET is_blocked = true,
      updated_at = NOW()
  WHERE id = p_accused_id;

  -- Update report status
  UPDATE reports
  SET status = 'blocked',
      assigned_moderator_id = v_mod_id,
      updated_at = NOW()
  WHERE id = p_report_id;

  -- Audit log (IDs only)
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    v_mod_id,
    'user_blocked',
    'profile:' || p_accused_id::text,
    jsonb_build_object('report_id', p_report_id)
  );
END;
$$;

-- Submit Appeal (Blocked User)
CREATE OR REPLACE FUNCTION submit_moderation_appeal(
  p_report_id UUID,
  p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_appeal_id UUID;
  v_existing_appeal_count INT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- Check if already appealed for this report
  SELECT COUNT(*) INTO v_existing_appeal_count
  FROM appeals
  WHERE report_id = p_report_id AND appellant_id = v_user_id;

  IF v_existing_appeal_count > 0 THEN
    RAISE EXCEPTION 'An appeal has already been submitted for this report.';
  END IF;

  INSERT INTO appeals (
    report_id,
    appellant_id,
    reason,
    status
  ) VALUES (
    p_report_id,
    v_user_id,
    p_reason,
    'appealed'
  ) RETURNING id INTO v_appeal_id;

  UPDATE reports
  SET status = 'appealed',
      updated_at = NOW()
  WHERE id = p_report_id;

  -- Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    v_user_id,
    'appeal_submitted',
    'appeal:' || v_appeal_id::text,
    jsonb_build_object('report_id', p_report_id)
  );

  RETURN v_appeal_id;
END;
$$;

-- Resolve Appeal (Two-Moderator Rule: decider != blocker/assignee)
CREATE OR REPLACE FUNCTION resolve_moderation_appeal(
  p_appeal_id UUID,
  p_decision TEXT, -- 'approved' or 'rejected'
  p_note TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deciding_mod_id UUID;
  v_blocking_mod_id UUID;
  v_appellant_id UUID;
  v_report_id UUID;
BEGIN
  v_deciding_mod_id := auth.uid();
  IF NOT EXISTS (SELECT 1 FROM app_roles WHERE user_id = v_deciding_mod_id AND role = 'moderator') THEN
    RAISE EXCEPTION 'Unauthorized: Only moderators can resolve appeals.';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision. Must be approved or rejected.';
  END IF;

  -- Fetch appeal and associated report
  SELECT a.appellant_id, a.report_id, r.assigned_moderator_id
  INTO v_appellant_id, v_report_id, v_blocking_mod_id
  FROM appeals a
  JOIN reports r ON r.id = a.report_id
  WHERE a.id = p_appeal_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appeal not found.';
  END IF;

  -- TWO-MODERATOR RULE: The deciding moderator MUST be different from the moderator who actioned/blocked
  IF v_blocking_mod_id IS NOT NULL AND v_deciding_mod_id = v_blocking_mod_id THEN
    RAISE EXCEPTION 'Two-moderator rule: An appeal cannot be decided by the moderator who originally actioned the report.';
  END IF;

  IF p_decision = 'approved' THEN
    -- Unblock appellant
    UPDATE profiles
    SET is_blocked = false,
        updated_at = NOW()
    WHERE id = v_appellant_id;

    UPDATE appeals
    SET status = 'dismissed'
    WHERE id = p_appeal_id;

    UPDATE reports
    SET status = 'dismissed',
        updated_at = NOW()
    WHERE id = v_report_id;
  ELSE
    UPDATE appeals
    SET status = 'blocked'
    WHERE id = p_appeal_id;

    UPDATE reports
    SET status = 'blocked',
        updated_at = NOW()
    WHERE id = v_report_id;
  END IF;

  -- Audit log
  INSERT INTO audit_log (actor_id, action, target, metadata)
  VALUES (
    v_deciding_mod_id,
    'appeal_resolved',
    'appeal:' || p_appeal_id::text,
    jsonb_build_object(
      'decision', p_decision,
      'appellant_id', v_appellant_id,
      'blocking_mod_id', v_blocking_mod_id
    )
  );
END;
$$;

-- ===== supabase/migrations/20261006000006_performance_indexes.sql =====
-- 20261006000006_performance_indexes.sql
-- Migration for Prompt 21: Database Query Performance & Key Foreign Key Indexing

-- 1. Messages Indexes (Optimized for real-time room chat pagination)
CREATE INDEX IF NOT EXISTS idx_messages_room_created 
  ON messages (room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_sender 
  ON messages (sender_id);

-- 2. Room Members Indexes (Optimized for active membership checks & user room listing)
CREATE INDEX IF NOT EXISTS idx_room_members_user_status 
  ON room_members (user_id, status);

CREATE INDEX IF NOT EXISTS idx_room_members_room_status 
  ON room_members (room_id, status);

-- 3. Tasks & Milestones Indexes (Optimized for Kanban board & progress calculation)
CREATE INDEX IF NOT EXISTS idx_tasks_room_status 
  ON tasks (room_id, status);

CREATE INDEX IF NOT EXISTS idx_tasks_parent_id 
  ON tasks (parent_id) WHERE parent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_milestones_room_due 
  ON milestones (room_id, due_date);

-- 4. Team Requests & Applications Indexes (Optimized for open requests feed)
CREATE INDEX IF NOT EXISTS idx_team_requests_status_created 
  ON team_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_applications_request_status 
  ON applications (request_id, status);

CREATE INDEX IF NOT EXISTS idx_applications_applicant 
  ON applications (applicant_id);

-- 5. Notifications & Mentor Invites Indexes (Optimized for user inbox badge queries)
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread 
  ON notifications (user_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mentor_invites_staff_status 
  ON mentor_invites (staff_id, status);

-- 6. Moderation & Audit Log Indexes
CREATE INDEX IF NOT EXISTS idx_reports_status_created 
  ON reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_log_created 
  ON audit_log (created_at DESC);

-- ===== supabase/migrations/20261009000000_meetings_rls_policies.sql =====
-- Allow active room members to view and create meetings, and allow creators or
-- active room leads to delete them.

GRANT SELECT, INSERT, DELETE ON TABLE public.meetings TO authenticated;

CREATE POLICY meetings_select_room_members ON meetings
  FOR SELECT USING (is_room_member(room_id, auth.uid()));

CREATE POLICY meetings_insert_room_members ON meetings
  FOR INSERT WITH CHECK (
    is_room_member(room_id, auth.uid())
    AND created_by = auth.uid()
  );

CREATE POLICY meetings_delete_creator_or_lead ON meetings
  FOR DELETE USING (
    is_room_member(room_id, auth.uid())
    AND (
      created_by = auth.uid()
      OR EXISTS (
        SELECT 1
        FROM room_members rm
        WHERE rm.room_id = meetings.room_id
          AND rm.user_id = auth.uid()
          AND rm.role = 'lead'
          AND rm.status = 'active'
      )
    )
  );

-- ===== supabase/migrations/20261009000001_room_files_schema_alignment.sql =====
-- Align room file metadata with the names used by the application.
ALTER TABLE public.room_files
  ADD COLUMN IF NOT EXISTS uploaded_by UUID REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.room_files
  ADD COLUMN IF NOT EXISTS file_type TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'room_files' AND column_name = 'uploader_id'
  ) THEN
    EXECUTE 'UPDATE public.room_files SET uploaded_by = COALESCE(uploaded_by, uploader_id) WHERE uploaded_by IS NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'room_files' AND column_name = 'mime_type'
  ) THEN
    EXECUTE 'UPDATE public.room_files SET file_type = COALESCE(file_type, mime_type) WHERE file_type IS NULL';
  END IF;
END $$;

UPDATE public.room_files
SET file_type = CASE
  WHEN lower(file_name) LIKE '%.pdf' THEN 'application/pdf'
  WHEN lower(file_name) LIKE '%.png' THEN 'image/png'
  WHEN lower(file_name) LIKE '%.jpg' OR lower(file_name) LIKE '%.jpeg' THEN 'image/jpeg'
  WHEN lower(file_name) LIKE '%.txt' THEN 'text/plain'
  WHEN lower(file_name) LIKE '%.doc' THEN 'application/msword'
  WHEN lower(file_name) LIKE '%.docx' THEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  WHEN lower(file_name) LIKE '%.ppt' THEN 'application/vnd.ms-powerpoint'
  WHEN lower(file_name) LIKE '%.pptx' THEN 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  WHEN lower(file_name) LIKE '%.xls' THEN 'application/vnd.ms-excel'
  WHEN lower(file_name) LIKE '%.xlsx' THEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ELSE 'application/octet-stream'
END
WHERE file_type IS NULL OR file_type = '';

ALTER TABLE public.room_files
  ALTER COLUMN uploaded_by SET NOT NULL,
  ALTER COLUMN file_type SET DEFAULT 'application/octet-stream',
  ALTER COLUMN file_type SET NOT NULL;

-- Replace the legacy uploader_id policy with the application's uploaded_by column.
DROP POLICY IF EXISTS room_files_insert_members ON public.room_files;
CREATE POLICY room_files_insert_members ON public.room_files
  FOR INSERT WITH CHECK (is_room_member(room_id, auth.uid()) AND uploaded_by = auth.uid());

NOTIFY pgrst, 'reload schema';

-- ===== supabase/migrations/20261010000000_lead_project_deletion.sql =====
-- Allow team leads to remove their own request or room. Related project rows
-- continue to be removed through their existing foreign-key cascades.
DROP POLICY IF EXISTS team_requests_delete_lead ON public.team_requests;
CREATE POLICY team_requests_delete_lead ON public.team_requests
  FOR DELETE USING (lead_id = auth.uid());

DROP POLICY IF EXISTS rooms_delete_lead ON public.rooms;
CREATE POLICY rooms_delete_lead ON public.rooms
  FOR DELETE USING (lead_id = auth.uid());

-- Application uploads are private to the applicant and the request's lead.
DROP POLICY IF EXISTS "Users can read application files" ON storage.objects;
DROP POLICY IF EXISTS "Users can read resumes" ON storage.objects;
DROP POLICY IF EXISTS application_files_read_owner_storage ON storage.objects;
CREATE POLICY application_files_read_owner_storage ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('application-files', 'resumes')
    AND EXISTS (
      SELECT 1
      FROM public.application_files af
      JOIN public.applications a ON a.id = af.application_id
      JOIN public.team_requests tr ON tr.id = a.request_id
      WHERE af.storage_path = storage.objects.name
        AND af.storage_path LIKE 'applications/' || a.id::text || '/%'
        AND (a.applicant_id = auth.uid() OR tr.lead_id = auth.uid())
    )
  );

-- Storage objects must be removed before their metadata rows are cascaded.
-- Replace the legacy bucket-wide delete grant with per-application ownership.
DROP POLICY IF EXISTS "Users can delete application files" ON storage.objects;
DROP POLICY IF EXISTS application_files_delete_owner_storage ON storage.objects;

CREATE POLICY application_files_delete_owner_storage ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('application-files', 'resumes')
    AND EXISTS (
      SELECT 1
      FROM public.application_files af
      JOIN public.applications a ON a.id = af.application_id
      JOIN public.team_requests tr ON tr.id = a.request_id
      WHERE af.storage_path = storage.objects.name
        AND af.storage_path LIKE 'applications/' || a.id::text || '/%'
        AND (a.applicant_id = auth.uid() OR tr.lead_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS room_files_delete_uploader_or_lead_storage ON storage.objects;
CREATE POLICY room_files_delete_uploader_or_lead_storage ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'room-files'
    AND EXISTS (
      SELECT 1 FROM public.room_files rf
      JOIN public.rooms r ON r.id = rf.room_id
      WHERE rf.storage_path = storage.objects.name
        AND (rf.uploaded_by = auth.uid() OR r.lead_id = auth.uid())
    )
  );

-- ===== supabase/migrations/20261011000000_milestones_rls_and_room_files.sql =====
-- Complete Row-Level Security Policies for Student Project Hub

-- 1. Grant table access
GRANT ALL ON TABLE public.task_assignees TO authenticated;
GRANT ALL ON TABLE public.task_comments TO authenticated;
GRANT ALL ON TABLE public.task_attachments TO authenticated;
GRANT ALL ON TABLE public.milestones TO authenticated;
GRANT ALL ON TABLE public.meetings TO authenticated;
GRANT ALL ON TABLE public.reactions TO authenticated;
GRANT ALL ON TABLE public.mentions TO authenticated;
GRANT ALL ON TABLE public.push_subscriptions TO authenticated;
GRANT ALL ON TABLE public.ai_usage TO authenticated;

-- 2. Task Assignees Policies
DROP POLICY IF EXISTS task_assignees_select_members ON public.task_assignees;
CREATE POLICY task_assignees_select_members ON public.task_assignees
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_assignees.task_id
        AND (is_room_member(t.room_id, auth.uid()) OR is_active_mentor(t.room_id, auth.uid()))
    )
  );

DROP POLICY IF EXISTS task_assignees_insert_members ON public.task_assignees;
CREATE POLICY task_assignees_insert_members ON public.task_assignees
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_assignees.task_id
        AND is_room_member(t.room_id, auth.uid())
    )
  );

DROP POLICY IF EXISTS task_assignees_delete_members ON public.task_assignees;
CREATE POLICY task_assignees_delete_members ON public.task_assignees
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_assignees.task_id
        AND is_room_member(t.room_id, auth.uid())
    )
  );

-- 3. Task Comments Policies
DROP POLICY IF EXISTS task_comments_select_members ON public.task_comments;
CREATE POLICY task_comments_select_members ON public.task_comments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_comments.task_id
        AND (is_room_member(t.room_id, auth.uid()) OR is_active_mentor(t.room_id, auth.uid()))
    )
  );

DROP POLICY IF EXISTS task_comments_insert_members ON public.task_comments;
CREATE POLICY task_comments_insert_members ON public.task_comments
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_comments.task_id
        AND is_room_member(t.room_id, auth.uid())
    )
    AND author_id = auth.uid()
  );

DROP POLICY IF EXISTS task_comments_delete_author ON public.task_comments;
CREATE POLICY task_comments_delete_author ON public.task_comments
  FOR DELETE USING (author_id = auth.uid());

-- 4. Task Attachments Policies
DROP POLICY IF EXISTS task_attachments_select_members ON public.task_attachments;
CREATE POLICY task_attachments_select_members ON public.task_attachments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_attachments.task_id
        AND (is_room_member(t.room_id, auth.uid()) OR is_active_mentor(t.room_id, auth.uid()))
    )
  );

DROP POLICY IF EXISTS task_attachments_insert_members ON public.task_attachments;
CREATE POLICY task_attachments_insert_members ON public.task_attachments
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_attachments.task_id
        AND is_room_member(t.room_id, auth.uid())
    )
  );

DROP POLICY IF EXISTS task_attachments_delete_members ON public.task_attachments;
CREATE POLICY task_attachments_delete_members ON public.task_attachments
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_attachments.task_id
        AND is_room_member(t.room_id, auth.uid())
    )
  );

-- 5. Milestones Policies
DROP POLICY IF EXISTS milestones_select_room_members ON public.milestones;
CREATE POLICY milestones_select_room_members ON public.milestones
  FOR SELECT USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));

DROP POLICY IF EXISTS milestones_insert_room_members ON public.milestones;
CREATE POLICY milestones_insert_room_members ON public.milestones
  FOR INSERT WITH CHECK (is_room_member(room_id, auth.uid()));

DROP POLICY IF EXISTS milestones_update_room_members ON public.milestones;
CREATE POLICY milestones_update_room_members ON public.milestones
  FOR UPDATE USING (is_room_member(room_id, auth.uid()));

DROP POLICY IF EXISTS milestones_delete_room_members ON public.milestones;
CREATE POLICY milestones_delete_room_members ON public.milestones
  FOR DELETE USING (is_room_member(room_id, auth.uid()));

-- 6. Meetings Policies
DROP POLICY IF EXISTS meetings_select_room_members ON public.meetings;
CREATE POLICY meetings_select_room_members ON public.meetings
  FOR SELECT USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));

DROP POLICY IF EXISTS meetings_insert_room_members ON public.meetings;
CREATE POLICY meetings_insert_room_members ON public.meetings
  FOR INSERT WITH CHECK (
    is_room_member(room_id, auth.uid())
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS meetings_delete_creator_or_lead ON public.meetings;
CREATE POLICY meetings_delete_creator_or_lead ON public.meetings
  FOR DELETE USING (
    is_room_member(room_id, auth.uid())
    AND (
      created_by = auth.uid()
      OR EXISTS (
        SELECT 1
        FROM room_members rm
        WHERE rm.room_id = meetings.room_id
          AND rm.user_id = auth.uid()
          AND rm.role = 'lead'
          AND rm.status = 'active'
      )
    )
  );

-- 7. Reactions & Mentions Policies
DROP POLICY IF EXISTS reactions_select ON public.reactions;
CREATE POLICY reactions_select ON public.reactions FOR SELECT USING (true);

DROP POLICY IF EXISTS reactions_insert ON public.reactions;
CREATE POLICY reactions_insert ON public.reactions FOR INSERT WITH CHECK (auth.uid() IS NOT NULL AND user_id = auth.uid());

DROP POLICY IF EXISTS reactions_delete ON public.reactions;
CREATE POLICY reactions_delete ON public.reactions FOR DELETE USING (user_id = auth.uid());

DROP POLICY IF EXISTS mentions_select ON public.mentions;
CREATE POLICY mentions_select ON public.mentions FOR SELECT USING (true);

DROP POLICY IF EXISTS mentions_insert ON public.mentions;
CREATE POLICY mentions_insert ON public.mentions FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS mentions_delete ON public.mentions;
CREATE POLICY mentions_delete ON public.mentions FOR DELETE USING (auth.uid() IS NOT NULL);

-- 8. Push Subscriptions & AI Usage Policies
DROP POLICY IF EXISTS push_subscriptions_all_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_all_own ON public.push_subscriptions
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS ai_usage_all_own ON public.ai_usage;
CREATE POLICY ai_usage_all_own ON public.ai_usage
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

NOTIFY pgrst, 'reload schema';

-- ===== supabase/migrations/20261221000000_query_access_indexes.sql =====
-- Add indexes for frequently used room, inbox, and moderation query patterns.
-- The matching application queries filter or join by the leading columns and
-- order by the final timestamp column where applicable.

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_room_files_room_created
  ON public.room_files (room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_meetings_room_scheduled
  ON public.meetings (room_id, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_room_events_room_created
  ON public.room_events (room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_task_comments_task
  ON public.task_comments (task_id);

CREATE INDEX IF NOT EXISTS idx_task_attachments_task
  ON public.task_attachments (task_id);

CREATE INDEX IF NOT EXISTS idx_mentions_message
  ON public.mentions (message_id);

CREATE INDEX IF NOT EXISTS idx_reports_reporter_created
  ON public.reports (reporter_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reports_created
  ON public.reports (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_applications_applicant_created
  ON public.applications (applicant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_applications_applicant_updated
  ON public.applications (applicant_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_applications_applicant_status_created
  ON public.applications (applicant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_team_requests_lead_created
  ON public.team_requests (lead_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rooms_lead
  ON public.rooms (lead_id);

-- This index duplicates idx_notifications_user_unread from the performance
-- migration; remove the older copy to avoid duplicate write/storage overhead.
DROP INDEX IF EXISTS public.idx_notifications_user_read;

-- Rollback: drop the indexes above and recreate the removed index:
-- CREATE INDEX idx_notifications_user_read
--   ON public.notifications (user_id, is_read, created_at DESC);

-- ===== supabase/migrations/20261221000001_security_hardening.sql =====
-- Restrict caller-supplied actor IDs in SECURITY DEFINER room procedures.
ALTER FUNCTION public.execute_lead_swap(uuid, uuid, boolean) RENAME TO execute_lead_swap_unchecked;
ALTER FUNCTION public.remove_room_member(uuid, uuid, uuid, text) RENAME TO remove_room_member_unchecked;
ALTER FUNCTION public.leave_room(uuid, uuid) RENAME TO leave_room_unchecked;
ALTER FUNCTION public.re_add_room_member(uuid, uuid, uuid) RENAME TO re_add_room_member_unchecked;
ALTER FUNCTION public.update_member_permissions(uuid, uuid, uuid, boolean, boolean, boolean)
  RENAME TO update_member_permissions_unchecked;

REVOKE ALL ON FUNCTION public.execute_lead_swap_unchecked(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_room_member_unchecked(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.leave_room_unchecked(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.re_add_room_member_unchecked(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_member_permissions_unchecked(uuid, uuid, uuid, boolean, boolean, boolean)
  FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.invite_staff_mentor(uuid, uuid, uuid, timestamptz, text)
  RENAME TO invite_staff_mentor_unchecked;
ALTER FUNCTION public.respond_to_mentor_invite(uuid, uuid, boolean)
  RENAME TO respond_to_mentor_invite_unchecked;
ALTER FUNCTION public.expire_stale_mentor_invites(timestamptz)
  RENAME TO expire_stale_mentor_invites_unchecked;
REVOKE ALL ON FUNCTION public.invite_staff_mentor_unchecked(uuid, uuid, uuid, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.respond_to_mentor_invite_unchecked(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_stale_mentor_invites_unchecked(timestamptz)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_active_profile(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND auth.uid() = p_user_id
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = p_user_id AND is_blocked = FALSE AND is_deactivated = FALSE
        AND consent_version = 'v1.0'
    );
$$;
REVOKE ALL ON FUNCTION public.is_active_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_profile(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.is_request_lead(p_request_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND auth.uid() = p_user_id
    AND public.is_active_profile(p_user_id)
    AND EXISTS (
      SELECT 1 FROM public.team_requests
      WHERE id = p_request_id AND lead_id = p_user_id
    );
$$;

CREATE OR REPLACE FUNCTION public.can_view_request(p_request_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND auth.uid() = p_user_id
    AND EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      JOIN public.team_requests AS request ON request.id = p_request_id
      WHERE profile.id = p_user_id
        AND profile.kind = 'student'
        AND profile.is_blocked = FALSE
        AND profile.is_deactivated = FALSE
        AND profile.consent_version = 'v1.0'
        AND (
          COALESCE(cardinality(request.filter_years), 0) = 0
          OR profile.admission_year = ANY(request.filter_years)
        )
        AND (
          COALESCE(cardinality(request.filter_departments), 0) = 0
          OR profile.department = ANY(request.filter_departments)
        )
        AND (
          COALESCE(cardinality(request.filter_genders), 0) = 0
          OR (
            profile.gender NOT IN ('other', 'prefer_not_to_say')
            AND profile.gender = ANY(request.filter_genders)
          )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_view_request(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_request(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.is_room_member(p_room_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND auth.uid() = p_user_id
    AND public.is_active_profile(p_user_id)
    AND EXISTS (
      SELECT 1 FROM public.room_members
      WHERE room_id = p_room_id AND user_id = p_user_id AND status = 'active'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_active_mentor(p_room_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND auth.uid() = p_user_id
    AND public.is_active_profile(p_user_id)
    AND EXISTS (
      SELECT 1 FROM public.room_members
      WHERE room_id = p_room_id AND user_id = p_user_id
        AND role = 'mentor' AND status = 'active'
    );
$$;

CREATE OR REPLACE FUNCTION public.invite_staff_mentor(
  p_room_id uuid, p_inviter_id uuid, p_staff_id uuid, p_expires_at timestamptz, p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_inviter_id OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  RETURN public.invite_staff_mentor_unchecked(p_room_id, p_inviter_id, p_staff_id, p_expires_at, p_note);
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_mentor_invite(p_invite_id uuid, p_staff_id uuid, p_accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_staff_id OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  RETURN public.respond_to_mentor_invite_unchecked(p_invite_id, p_staff_id, p_accept);
END;
$$;

CREATE OR REPLACE FUNCTION public.expire_stale_mentor_invites(p_current_time timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) OR NOT EXISTS (
    SELECT 1 FROM public.app_roles
    WHERE user_id = auth.uid() AND role IN ('owner', 'moderator')
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  IF p_current_time > now() + interval '1 minute' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Expiry time cannot be in the future');
  END IF;
  RETURN public.expire_stale_mentor_invites_unchecked(p_current_time);
END;
$$;

REVOKE ALL ON FUNCTION public.invite_staff_mentor(uuid, uuid, uuid, timestamptz, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.respond_to_mentor_invite(uuid, uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.expire_stale_mentor_invites(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_staff_mentor(uuid, uuid, uuid, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_mentor_invite(uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_mentor_invites(timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.execute_lead_swap(p_transfer_id uuid, p_responder_id uuid, p_accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_responder_id OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  RETURN public.execute_lead_swap_unchecked(p_transfer_id, p_responder_id, p_accept);
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_room_member(p_room_id uuid, p_lead_id uuid, p_target_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_lead_id OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  RETURN public.remove_room_member_unchecked(p_room_id, p_lead_id, p_target_user_id, p_reason);
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_room(p_room_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
  v_member_id uuid;
  v_other_student_count integer;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  SELECT * INTO v_room
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Room not found.');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = p_user_id AND status = 'active'
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'User is not an active member of this room.');
  END IF;

  IF v_room.lead_id = p_user_id THEN
    SELECT count(*)::integer INTO v_other_student_count
    FROM public.room_members
    WHERE room_id = p_room_id
      AND user_id <> p_user_id
      AND status = 'active'
      AND role <> 'mentor';

    IF v_other_student_count > 0 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Project lead must transfer leadership to another member before leaving.');
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'The project lead cannot leave this room. Delete the room if no active student members remain.');
  END IF;

  UPDATE public.room_members
  SET status = 'left', updated_at = now()
  WHERE room_id = p_room_id AND user_id = p_user_id AND status = 'active'
  RETURNING id INTO v_member_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User is not an active member of this room.');
  END IF;

  INSERT INTO public.room_events (room_id, actor_id, event_type, metadata)
  VALUES (p_room_id, p_user_id, 'member_left', jsonb_build_object('user_id', p_user_id));
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (p_user_id, 'room.member_left', p_room_id::text, jsonb_build_object('user_id', p_user_id));

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.re_add_room_member(p_room_id uuid, p_actor_id uuid, p_target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_actor_id OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  RETURN public.re_add_room_member_unchecked(p_room_id, p_actor_id, p_target_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_member_permissions(
  p_room_id uuid,
  p_lead_id uuid,
  p_target_user_id uuid,
  p_can_edit_tasks boolean,
  p_can_set_deadlines boolean,
  p_can_invite_mentors boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_lead_id OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  RETURN public.update_member_permissions_unchecked(
    p_room_id, p_lead_id, p_target_user_id,
    p_can_edit_tasks, p_can_set_deadlines, p_can_invite_mentors
  );
END;
$$;

REVOKE ALL ON FUNCTION public.execute_lead_swap(uuid, uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_room_member(uuid, uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.leave_room(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.re_add_room_member(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_member_permissions(uuid, uuid, uuid, boolean, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.execute_lead_swap(uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_room_member(uuid, uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_room(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.re_add_room_member(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_permissions(uuid, uuid, uuid, boolean, boolean, boolean) TO authenticated;

-- Profiles are visible only to signed-in users and self-service writes cannot change moderation fields.
DROP POLICY IF EXISTS profiles_select_self_or_public ON public.profiles;
CREATE POLICY profiles_select_self_or_public ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR is_deactivated = FALSE);

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id AND is_blocked = FALSE AND is_deactivated = FALSE AND consent_version = 'v1.0')
  WITH CHECK (auth.uid() = id AND is_blocked = FALSE AND is_deactivated = FALSE AND consent_version = 'v1.0');

REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.profiles FROM anon;
GRANT SELECT ON TABLE public.profiles TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.profiles FROM authenticated;
REVOKE UPDATE (display_name, admission_year, department, gender, consent_version, consent_given_at, updated_at)
  ON TABLE public.profiles FROM authenticated;
GRANT UPDATE (display_name, gender, updated_at)
  ON TABLE public.profiles TO authenticated;

-- Enforce account status and completed onboarding on direct PostgREST access too.
DO $active_profile_policies$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'app_roles', 'team_requests', 'applications', 'application_files', 'rooms',
    'room_members', 'room_events', 'mentor_invites', 'lead_transfers', 'messages',
    'reactions', 'mentions', 'room_files', 'tasks', 'task_assignees', 'task_comments',
    'task_attachments', 'milestones', 'meetings', 'notifications', 'push_subscriptions',
    'audit_log', 'ai_usage', 'reports'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS active_profile_required ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY active_profile_required ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.is_active_profile(auth.uid())) WITH CHECK (public.is_active_profile(auth.uid()))',
      table_name
    );
  END LOOP;
END;
$active_profile_policies$;

-- Memberships can be read by the user or room participants; all membership changes use
-- authorized server actions or the guarded SECURITY DEFINER procedures above.
DROP POLICY IF EXISTS room_members_select_members ON public.room_members;
DROP POLICY IF EXISTS room_members_select ON public.room_members;
DROP POLICY IF EXISTS room_members_insert ON public.room_members;
DROP POLICY IF EXISTS room_members_update ON public.room_members;
DROP POLICY IF EXISTS room_members_insert_members ON public.room_members;
DROP POLICY IF EXISTS room_members_update_members ON public.room_members;
CREATE POLICY room_members_select_scoped ON public.room_members
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR is_room_member(room_id, auth.uid())
    OR is_active_mentor(room_id, auth.uid())
  );
GRANT SELECT ON TABLE public.room_members TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.room_members FROM anon, authenticated;

-- Notifications may only be inserted for the caller; trusted server actions use the service role.
DROP POLICY IF EXISTS notifications_insert_auth ON public.notifications;
DROP POLICY IF EXISTS notifications_insert_self ON public.notifications;
CREATE POLICY notifications_insert_self ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
REVOKE ALL ON TABLE public.notifications FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notifications TO authenticated;

-- Reactions and mentions are visible and mutable only within an active room conversation.
CREATE INDEX IF NOT EXISTS idx_reactions_room_id ON public.reactions(room_id);
CREATE OR REPLACE FUNCTION public.set_reaction_room_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room_id uuid;
BEGIN
  SELECT room_id INTO v_room_id
  FROM public.messages
  WHERE id = NEW.message_id;
  IF v_room_id IS NULL THEN
    RAISE EXCEPTION 'Reaction message not found';
  END IF;
  IF NEW.room_id IS NOT NULL AND NEW.room_id <> v_room_id THEN
    RAISE EXCEPTION 'Reaction room must match its message';
  END IF;
  NEW.room_id := v_room_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER set_reaction_room_id_insert
  BEFORE INSERT ON public.reactions
  FOR EACH ROW EXECUTE FUNCTION public.set_reaction_room_id();
CREATE TRIGGER set_reaction_room_id_update
  BEFORE UPDATE OF message_id, room_id ON public.reactions
  FOR EACH ROW EXECUTE FUNCTION public.set_reaction_room_id();

DROP POLICY IF EXISTS reactions_select ON public.reactions;
DROP POLICY IF EXISTS reactions_insert ON public.reactions;
DROP POLICY IF EXISTS reactions_delete ON public.reactions;
CREATE POLICY reactions_select_members ON public.reactions
  FOR SELECT TO authenticated
  USING (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()));
CREATE POLICY reactions_insert_members ON public.reactions
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()))
  );
CREATE POLICY reactions_delete_owner_or_message_sender ON public.reactions
  FOR DELETE TO authenticated
  USING (
    (
      user_id = auth.uid()
      AND (is_room_member(room_id, auth.uid()) OR is_active_mentor(room_id, auth.uid()))
    )
    OR EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = reactions.message_id AND m.sender_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS mentions_select ON public.mentions;
DROP POLICY IF EXISTS mentions_insert ON public.mentions;
DROP POLICY IF EXISTS mentions_delete ON public.mentions;
CREATE POLICY mentions_select_members ON public.mentions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = mentions.message_id
        AND (is_room_member(m.room_id, auth.uid()) OR is_active_mentor(m.room_id, auth.uid()))
    )
  );
CREATE POLICY mentions_insert_members ON public.mentions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.messages m
      JOIN public.room_members target
        ON target.room_id = m.room_id
       AND target.user_id = mentions.mentioned_user_id
       AND target.status = 'active'
      WHERE m.id = mentions.message_id
        AND m.sender_id = auth.uid()
        AND (is_room_member(m.room_id, auth.uid()) OR is_active_mentor(m.room_id, auth.uid()))
    )
  );
CREATE POLICY mentions_delete_message_sender ON public.mentions
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = mentions.message_id AND m.sender_id = auth.uid()
    )
  );

-- Replace legacy bucket-wide room-file policies with active room participant checks.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES
  ('application-files', 'application-files', false, 10485760),
  ('resumes', 'resumes', false, 10485760),
  ('room-files', 'room-files', false, 10485760)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit;

DROP POLICY IF EXISTS "Authenticated users can upload application files" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload resumes" ON storage.objects;
CREATE POLICY application_files_upload_owner_storage ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('application-files', 'resumes')
    AND EXISTS (
      SELECT 1 FROM public.applications a
      WHERE a.id::text = split_part(name, '/', 2)
        AND a.applicant_id = auth.uid()
        AND split_part(name, '/', 1) = 'applications'
    )
  );

DO $$
DECLARE
  policy_row record;
BEGIN
  FOR policy_row IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (
        policyname ILIKE '%room%file%'
        OR COALESCE(qual, '') ILIKE '%room-files%'
        OR COALESCE(with_check, '') ILIKE '%room-files%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', policy_row.policyname);
  END LOOP;
END;
$$;

CREATE POLICY room_files_upload_members_storage ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'room-files'
    AND EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id::text = split_part(name, '/', 2)
        AND (is_room_member(r.id, auth.uid()) OR is_active_mentor(r.id, auth.uid()))
    )
  );

CREATE POLICY room_files_read_members_storage ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'room-files'
    AND EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id::text = split_part(name, '/', 2)
        AND (is_room_member(r.id, auth.uid()) OR is_active_mentor(r.id, auth.uid()))
    )
  );

CREATE POLICY room_files_delete_uploader_or_lead_storage ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'room-files'
    AND EXISTS (
      SELECT 1
      FROM public.room_files rf
      JOIN public.rooms r ON r.id = rf.room_id
      WHERE rf.storage_path = name
        AND (rf.uploaded_by = auth.uid() OR r.lead_id = auth.uid())
    )
  );

NOTIFY pgrst, 'reload schema';

-- Final contract and security fixes. These are kept last so the fresh-install
-- script exposes one effective set of policies and RPC permissions.

-- Canonical columns used by the application and database functions.
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS name text;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS initial_request_id uuid REFERENCES public.team_requests(id) ON DELETE CASCADE;
UPDATE public.rooms r SET name = tr.title FROM public.team_requests tr
  WHERE r.request_id = tr.id AND r.name IS NULL;
UPDATE public.rooms SET initial_request_id = request_id WHERE initial_request_id IS NULL;
CREATE OR REPLACE FUNCTION public.sync_room_request_ids() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.request_id IS NULL THEN NEW.request_id := NEW.initial_request_id; END IF;
  IF NEW.initial_request_id IS NULL THEN NEW.initial_request_id := NEW.request_id; END IF;
  IF NEW.request_id IS DISTINCT FROM NEW.initial_request_id THEN RAISE EXCEPTION 'Room request identifiers must match'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER sync_room_request_ids BEFORE INSERT OR UPDATE OF request_id, initial_request_id ON public.rooms
  FOR EACH ROW EXECUTE FUNCTION public.sync_room_request_ids();
ALTER TABLE public.rooms ALTER COLUMN name SET DEFAULT 'Project room';
UPDATE public.rooms SET name = 'Project room' WHERE name IS NULL;
ALTER TABLE public.rooms ALTER COLUMN name SET NOT NULL;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_edited boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS reply_to_id uuid REFERENCES public.messages(id) ON DELETE SET NULL;
UPDATE public.messages SET reply_to_id = parent_message_id WHERE reply_to_id IS NULL;
CREATE OR REPLACE FUNCTION public.sync_message_reply_ids() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_message_id IS NULL THEN NEW.parent_message_id := NEW.reply_to_id; END IF;
  IF NEW.reply_to_id IS NULL THEN NEW.reply_to_id := NEW.parent_message_id; END IF;
  IF NEW.parent_message_id IS DISTINCT FROM NEW.reply_to_id THEN RAISE EXCEPTION 'Message reply identifiers must match'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER sync_message_reply_ids BEFORE INSERT OR UPDATE OF parent_message_id, reply_to_id ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.sync_message_reply_ids();
ALTER TABLE public.application_files ADD COLUMN IF NOT EXISTS file_name text;
UPDATE public.application_files af SET file_name = split_part(af.storage_path, '/', array_length(string_to_array(af.storage_path, '/'), 1))
  WHERE af.file_name IS NULL;
ALTER TABLE public.application_files ALTER COLUMN file_name SET DEFAULT 'upload';
UPDATE public.application_files SET file_name = 'upload' WHERE file_name IS NULL;
ALTER TABLE public.application_files ALTER COLUMN file_name SET NOT NULL;

-- Role checks must bypass app_roles RLS to avoid recursive policy evaluation.
CREATE OR REPLACE FUNCTION public.has_app_role(p_user_id uuid, p_role public.app_role_enum)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$ SELECT auth.uid() = p_user_id AND public.is_active_profile(p_user_id) AND EXISTS (
  SELECT 1 FROM public.app_roles ar WHERE ar.user_id = p_user_id AND ar.role = p_role
); $$;
REVOKE ALL ON FUNCTION public.has_app_role(uuid, public.app_role_enum) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_app_role(uuid, public.app_role_enum) TO authenticated;
DROP POLICY IF EXISTS app_roles_select_owner ON public.app_roles;
DROP POLICY IF EXISTS app_roles_select_self_or_owner ON public.app_roles;
CREATE POLICY app_roles_select_self_or_owner ON public.app_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_app_role(auth.uid(), 'owner'));
REVOKE INSERT, UPDATE, DELETE ON public.app_roles FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_app_role(p_user_id uuid, p_role public.app_role_enum, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_mod_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_app_role(auth.uid(), 'owner') THEN
    RAISE EXCEPTION 'Owner role required';
  END IF;
  IF p_user_id = auth.uid() AND p_role = 'owner' AND NOT p_enabled THEN
    RAISE EXCEPTION 'Cannot remove your own owner role';
  END IF;
  IF p_role = 'moderator' AND NOT p_enabled THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('moderator-count', 71));
    SELECT count(*) INTO v_mod_count FROM public.app_roles WHERE role = 'moderator';
    IF v_mod_count <= 2 THEN RAISE EXCEPTION 'At least two moderators must remain'; END IF;
  END IF;
  IF p_enabled THEN
    INSERT INTO public.app_roles(user_id, role) VALUES (p_user_id, p_role) ON CONFLICT (user_id, role) DO NOTHING;
  ELSE
    DELETE FROM public.app_roles WHERE user_id = p_user_id AND role = p_role;
  END IF;
END; $$;
REVOKE ALL ON FUNCTION public.set_app_role(uuid, public.app_role_enum, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_app_role(uuid, public.app_role_enum, boolean) TO authenticated;

-- Reconcile invalid moderation statuses and the notification link column.
-- 'blocked' is the report status for a punitive block; appeals use dismissed
-- for an upheld decision, and appealed for an open appeal.
CREATE OR REPLACE FUNCTION public.block_user_from_report(p_report_id uuid, p_accused_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR NOT public.has_app_role(v_actor, 'moderator') THEN RAISE EXCEPTION 'Moderator role required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.reports WHERE id = p_report_id AND target_type = 'user' AND target_id = p_accused_id) THEN
    RAISE EXCEPTION 'Report target mismatch';
  END IF;
  UPDATE public.profiles SET is_blocked = true, updated_at = now() WHERE id = p_accused_id;
  UPDATE public.reports SET status = 'blocked', assigned_moderator_id = v_actor, updated_at = now() WHERE id = p_report_id;
  INSERT INTO public.audit_log(actor_id, action, target, metadata)
    VALUES (v_actor, 'user_blocked', 'profile:' || p_accused_id::text, jsonb_build_object('report_id', p_report_id, 'reason', p_reason));
  INSERT INTO public.notifications(user_id, type, title, body, link)
    VALUES (p_accused_id, 'system_announcement', 'Account blocked', COALESCE(p_reason, 'A moderator blocked your account.'), '/blocked');
END; $$;

CREATE OR REPLACE FUNCTION public.resolve_moderation_appeal(p_appeal_id uuid, p_decision text, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid(); v_report_id uuid; v_appellant uuid; v_assignee uuid;
BEGIN
  IF v_actor IS NULL OR NOT public.has_app_role(v_actor, 'moderator') THEN RAISE EXCEPTION 'Moderator role required'; END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'Invalid decision'; END IF;
  SELECT a.report_id, a.appellant_id, r.assigned_moderator_id INTO v_report_id, v_appellant, v_assignee
    FROM public.appeals a JOIN public.reports r ON r.id = a.report_id WHERE a.id = p_appeal_id FOR UPDATE OF a, r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Appeal not found'; END IF;
  IF v_actor = v_assignee THEN RAISE EXCEPTION 'A different moderator must decide this appeal'; END IF;
  IF p_decision = 'approved' THEN
    UPDATE public.profiles SET is_blocked = false, updated_at = now() WHERE id = v_appellant;
    UPDATE public.appeals SET status = 'dismissed' WHERE id = p_appeal_id;
    UPDATE public.reports SET status = 'dismissed', updated_at = now() WHERE id = v_report_id;
  ELSE
    UPDATE public.appeals SET status = 'blocked' WHERE id = p_appeal_id;
    UPDATE public.reports SET status = 'blocked', updated_at = now() WHERE id = v_report_id;
  END IF;
  INSERT INTO public.audit_log(actor_id, action, target, metadata)
    VALUES (v_actor, 'appeal_resolved', 'appeal:' || p_appeal_id::text, jsonb_build_object('decision', p_decision, 'note', p_note));
END; $$;
REVOKE ALL ON FUNCTION public.block_user_from_report(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.resolve_moderation_appeal(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.block_user_from_report(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_moderation_appeal(uuid, text, text) TO authenticated;

-- Close unsafe broad policies and provide scoped DML for application and room data.
DROP POLICY IF EXISTS notifications_insert_self ON public.notifications;
DROP POLICY IF EXISTS notifications_insert_auth ON public.notifications;
REVOKE INSERT ON public.notifications FROM authenticated, anon;
DROP POLICY IF EXISTS applications_insert_applicant ON public.applications;
CREATE POLICY applications_insert_applicant ON public.applications FOR INSERT TO authenticated
  WITH CHECK (applicant_id = auth.uid() AND status = 'applied' AND public.can_view_request(request_id, auth.uid())
    AND NOT public.is_request_lead(request_id, auth.uid()));
DROP POLICY IF EXISTS applications_update_applicant_or_lead ON public.applications;
CREATE POLICY applications_update_applicant_or_lead ON public.applications FOR UPDATE TO authenticated
  USING (applicant_id = auth.uid() OR public.is_request_lead(request_id, auth.uid()))
  WITH CHECK (applicant_id = auth.uid() OR public.is_request_lead(request_id, auth.uid()));
DROP POLICY IF EXISTS application_files_insert_applicant ON public.application_files;
CREATE POLICY application_files_insert_applicant ON public.application_files FOR INSERT TO authenticated
  WITH CHECK (
    uploader_id = auth.uid()
    AND storage_path LIKE 'applications/' || application_id::text || '/%'
    AND EXISTS (SELECT 1 FROM public.applications a WHERE a.id = application_id AND a.applicant_id = auth.uid())
  );
CREATE POLICY application_files_delete_applicant ON public.application_files FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.applications a WHERE a.id = application_id AND a.applicant_id = auth.uid()));
DROP POLICY IF EXISTS tasks_insert_members ON public.tasks;
DROP POLICY IF EXISTS tasks_update_members ON public.tasks;
CREATE POLICY tasks_insert_authorized ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid() AND EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = tasks.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_edit_tasks)));
CREATE POLICY tasks_update_authorized ON public.tasks FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = tasks.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_edit_tasks)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = tasks.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_edit_tasks)));
CREATE POLICY tasks_delete_authorized ON public.tasks FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = tasks.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND rm.role = 'lead'));

-- Moderation records and snapshots are written only by trusted RPCs/service role.
CREATE OR REPLACE FUNCTION public.create_report_with_snapshot(
  p_target_type text, p_target_id uuid, p_reason text, p_snapshot_data jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid(); v_id uuid; v_count integer; v_target jsonb;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT public.is_active_profile(v_actor) THEN RAISE EXCEPTION 'An active, onboarded account is required'; END IF;
  IF p_target_type NOT IN ('user', 'request', 'message') OR length(trim(p_reason)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid report';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 29));
  IF (p_target_type = 'user' AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_id))
    OR (p_target_type = 'request' AND NOT EXISTS (SELECT 1 FROM public.team_requests WHERE id = p_target_id))
    OR (p_target_type = 'message' AND NOT EXISTS (SELECT 1 FROM public.messages WHERE id = p_target_id)) THEN
    RAISE EXCEPTION 'Report target not found';
  END IF;
  IF p_target_type = 'user' THEN
    SELECT jsonb_build_object('id', id, 'display_name', display_name, 'department', department, 'kind', kind, 'bio', bio)
      INTO v_target FROM public.profiles WHERE id = p_target_id;
  ELSIF p_target_type = 'request' THEN
    SELECT jsonb_build_object('id', id, 'title', title, 'description', description, 'department', department,
      'required_skills', required_skills, 'min_capacity', min_capacity, 'max_capacity', max_capacity, 'created_at', created_at)
      INTO v_target FROM public.team_requests WHERE id = p_target_id;
  ELSE
    SELECT jsonb_build_object('id', id, 'sender_id', sender_id, 'content', content, 'created_at', created_at)
      INTO v_target FROM public.messages WHERE id = p_target_id;
  END IF;
  SELECT count(*) INTO v_count FROM public.reports WHERE reporter_id = v_actor AND created_at >= now() - interval '24 hours';
  IF v_count >= 5 THEN RAISE EXCEPTION 'Report limit reached'; END IF;
  INSERT INTO public.reports(reporter_id, target_type, target_id, reason, status)
    VALUES (v_actor, p_target_type, p_target_id, trim(p_reason), 'pending') RETURNING id INTO v_id;
  INSERT INTO public.report_snapshots(report_id, snapshot_data)
    VALUES (v_id, jsonb_build_object('target_type', p_target_type, 'target_id', p_target_id,
      'captured_at', now(), 'target', v_target));
  INSERT INTO public.audit_log(actor_id, action, target, metadata)
    VALUES (v_actor, 'report_created', 'report:' || v_id::text,
      jsonb_build_object('target_type', p_target_type, 'target_id', p_target_id));
  RETURN v_id;
END; $$;
REVOKE ALL ON FUNCTION public.create_report_with_snapshot(text, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_report_with_snapshot(text, uuid, text, jsonb) TO authenticated;
DROP POLICY IF EXISTS reports_insert_auth ON public.reports;
DROP POLICY IF EXISTS report_snapshots_select_mod ON public.report_snapshots;
CREATE POLICY report_snapshots_select_mod ON public.report_snapshots FOR SELECT TO authenticated
  USING (public.has_app_role(auth.uid(), 'moderator'));
REVOKE INSERT, UPDATE, DELETE ON public.report_snapshots FROM anon, authenticated;
NOTIFY pgrst, 'reload schema';

-- Follow-up contract and security review fixes.
ALTER TABLE public.application_files ADD COLUMN IF NOT EXISTS uploader_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.application_files ADD COLUMN IF NOT EXISTS mime_type text;
UPDATE public.application_files af SET uploader_id = a.applicant_id
  FROM public.applications a WHERE a.id = af.application_id AND af.uploader_id IS NULL;
UPDATE public.application_files SET mime_type = COALESCE(mime_type, file_type, 'application/octet-stream');
ALTER TABLE public.application_files ALTER COLUMN uploader_id SET NOT NULL;
ALTER TABLE public.application_files ALTER COLUMN mime_type SET NOT NULL;
CREATE OR REPLACE FUNCTION public.sync_application_file_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.uploader_id IS NULL THEN SELECT applicant_id INTO NEW.uploader_id FROM public.applications WHERE id = NEW.application_id; END IF;
  IF NEW.file_type IS NULL THEN NEW.file_type := NEW.mime_type; END IF;
  IF NEW.mime_type IS NULL THEN NEW.mime_type := NEW.file_type; END IF;
  IF NEW.file_type IS DISTINCT FROM NEW.mime_type THEN RAISE EXCEPTION 'Application file MIME types must match'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER sync_application_file_contract BEFORE INSERT OR UPDATE OF application_id, uploader_id, mime_type, file_type
  ON public.application_files FOR EACH ROW EXECUTE FUNCTION public.sync_application_file_contract();

ALTER TABLE public.team_requests ADD COLUMN IF NOT EXISTS department text;
ALTER TABLE public.team_requests ADD COLUMN IF NOT EXISTS required_skills text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.team_requests ADD COLUMN IF NOT EXISTS min_capacity integer;
ALTER TABLE public.team_requests ADD COLUMN IF NOT EXISTS max_capacity integer;
UPDATE public.team_requests tr SET department = p.department FROM public.profiles p
  WHERE p.id = tr.lead_id AND tr.department IS NULL;
UPDATE public.team_requests SET min_capacity = 1 WHERE min_capacity IS NULL;
UPDATE public.team_requests SET max_capacity = headcount WHERE max_capacity IS NULL;
ALTER TABLE public.team_requests ALTER COLUMN department SET DEFAULT '';
UPDATE public.team_requests SET department = '' WHERE department IS NULL;
ALTER TABLE public.team_requests ALTER COLUMN department SET NOT NULL;
ALTER TABLE public.team_requests ALTER COLUMN min_capacity SET NOT NULL;
ALTER TABLE public.team_requests ALTER COLUMN max_capacity SET NOT NULL;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio text;

DROP POLICY IF EXISTS reports_update_mod ON public.reports;
CREATE POLICY reports_update_mod ON public.reports FOR UPDATE TO authenticated
  USING (public.has_app_role(auth.uid(), 'moderator'))
  WITH CHECK (public.has_app_role(auth.uid(), 'moderator') AND assigned_moderator_id = auth.uid());
DROP POLICY IF EXISTS room_files_delete_uploader_or_lead ON public.room_files;
CREATE POLICY room_files_delete_uploader_or_lead ON public.room_files FOR DELETE TO authenticated
  USING ((uploaded_by = auth.uid() AND is_room_member(room_id, auth.uid()))
    OR EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.lead_id = auth.uid()));

DROP POLICY IF EXISTS task_assignees_insert_members ON public.task_assignees;
DROP POLICY IF EXISTS task_assignees_delete_members ON public.task_assignees;
CREATE POLICY task_assignees_insert_members ON public.task_assignees FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.tasks t JOIN public.room_members caller
      ON caller.room_id = t.room_id AND caller.user_id = auth.uid() AND caller.status = 'active'
      AND (caller.role = 'lead' OR caller.can_edit_tasks)
    JOIN public.room_members target ON target.room_id = t.room_id AND target.user_id = task_assignees.user_id AND target.status = 'active'
    WHERE t.id = task_assignees.task_id));
CREATE POLICY task_assignees_delete_members ON public.task_assignees FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t JOIN public.room_members caller
      ON caller.room_id = t.room_id AND caller.user_id = auth.uid() AND caller.status = 'active'
      AND (caller.role = 'lead' OR caller.can_edit_tasks) WHERE t.id = task_assignees.task_id));

DROP POLICY IF EXISTS milestones_insert_room_members ON public.milestones;
DROP POLICY IF EXISTS milestones_update_room_members ON public.milestones;
DROP POLICY IF EXISTS milestones_delete_room_members ON public.milestones;
CREATE POLICY milestones_insert_authorized ON public.milestones FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = milestones.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_set_deadlines)));
CREATE POLICY milestones_update_authorized ON public.milestones FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = milestones.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_set_deadlines)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = milestones.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_set_deadlines)));
CREATE POLICY milestones_delete_authorized ON public.milestones FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = milestones.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND rm.role = 'lead'));

DROP POLICY IF EXISTS ai_usage_all_own ON public.ai_usage;
REVOKE INSERT, UPDATE, DELETE ON public.ai_usage FROM anon, authenticated;
REVOKE ALL ON public.ai_usage FROM authenticated;
CREATE OR REPLACE FUNCTION public.consume_ai_quota() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RAISE EXCEPTION 'An active, onboarded account is required';
  END IF;
  INSERT INTO public.ai_usage(user_id, usage_date, query_count) VALUES (auth.uid(), current_date, 1)
  ON CONFLICT (user_id, usage_date) DO UPDATE SET query_count = public.ai_usage.query_count + 1
    WHERE public.ai_usage.query_count < 20
  RETURNING query_count INTO v_count;
  IF v_count IS NULL THEN RAISE EXCEPTION 'Daily AI limit reached'; END IF;
  RETURN v_count;
END; $$;
REVOKE ALL ON FUNCTION public.consume_ai_quota() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_ai_quota() TO authenticated;

DROP POLICY IF EXISTS audit_log_insert_auth ON public.audit_log;
CREATE POLICY audit_log_insert_actor_allowlisted ON public.audit_log FOR INSERT TO authenticated
  WITH CHECK (actor_id = auth.uid() AND action IN (
    'room_file.uploaded', 'room_file.deleted', 'application.selected', 'application.rejected',
    'application.waitlisted', 'invite.accepted', 'invite.declined', 'invite.expired', 'invite.revoked', 'headcount.raised',
    'member.replaced', 'staff_deactivated', 'staff_reactivated',
    'moderator_added', 'moderator_removed',
    'room.permissions_updated', 'room.lead_swap_offered', 'room.lead_swap_requested', 'room.lead_swapped',
    'room.member_removed', 'room.member_left', 'room.member_readded', 'request.closed',
    'request.followup_reopened', 'application_files.retention_cleanup'
  ));
REVOKE INSERT ON public.audit_log FROM anon;

DROP POLICY IF EXISTS room_events_insert_members ON public.room_events;
DROP POLICY IF EXISTS lead_transfers_insert_participants ON public.lead_transfers;
DROP POLICY IF EXISTS lead_transfers_update_participants ON public.lead_transfers;
REVOKE INSERT, UPDATE, DELETE ON public.room_events FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.lead_transfers FROM anon, authenticated;
GRANT INSERT ON public.room_events TO authenticated;
GRANT INSERT, UPDATE ON public.lead_transfers TO authenticated;
CREATE POLICY room_events_insert_actor_allowlist ON public.room_events FOR INSERT TO authenticated
  WITH CHECK (actor_id = auth.uid() AND CASE event_type
    WHEN 'permissions_updated' THEN EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = room_events.room_id
      AND rm.user_id = auth.uid() AND rm.role = 'lead' AND rm.status = 'active')
    WHEN 'lead_swap_declined' THEN EXISTS (SELECT 1 FROM public.lead_transfers lt WHERE lt.room_id = room_events.room_id
      AND lt.target_lead_id = auth.uid() AND lt.status = 'rejected')
    WHEN 'lead_swapped' THEN EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_events.room_id AND r.lead_id = auth.uid())
    WHEN 'member_removed' THEN EXISTS (SELECT 1 FROM public.room_members actor WHERE actor.room_id = room_events.room_id
        AND actor.user_id = auth.uid() AND actor.role = 'lead' AND actor.status = 'active')
      AND EXISTS (SELECT 1 FROM public.room_members target WHERE target.room_id = room_events.room_id
        AND target.user_id = (room_events.metadata ->> 'target_user_id')::uuid AND target.status = 'removed')
    WHEN 'member_left' THEN (room_events.metadata ->> 'user_id')::uuid = auth.uid()
      AND EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = room_events.room_id
        AND rm.user_id = auth.uid() AND rm.status = 'left')
    WHEN 'member_readded' THEN EXISTS (SELECT 1 FROM public.room_members actor WHERE actor.room_id = room_events.room_id
        AND actor.user_id = auth.uid() AND actor.role = 'lead' AND actor.status = 'active')
      AND EXISTS (SELECT 1 FROM public.room_members target WHERE target.room_id = room_events.room_id
        AND target.user_id = (room_events.metadata ->> 'user_id')::uuid AND target.status = 'active')
    ELSE false END);
CREATE POLICY lead_transfers_insert_lead ON public.lead_transfers FOR INSERT TO authenticated
  WITH CHECK (current_lead_id = auth.uid() AND status IN ('applied', 'selected') AND EXISTS (
    SELECT 1 FROM public.room_members target WHERE target.room_id = lead_transfers.room_id
      AND target.user_id = target_lead_id AND target.status = 'active' AND target.role <> 'mentor'
  ) AND EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.lead_id = auth.uid()));
CREATE POLICY lead_transfers_update_target ON public.lead_transfers FOR UPDATE TO authenticated
  USING (target_lead_id = auth.uid())
  WITH CHECK (target_lead_id = auth.uid() AND status IN ('accepted', 'rejected'));
CREATE OR REPLACE FUNCTION public.guard_lead_transfer_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF auth.role() = 'authenticated' AND (
    NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.current_lead_id IS DISTINCT FROM OLD.current_lead_id
    OR NEW.target_lead_id IS DISTINCT FROM OLD.target_lead_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR auth.uid() IS DISTINCT FROM OLD.target_lead_id OR NEW.status NOT IN ('accepted', 'rejected')
  ) THEN RAISE EXCEPTION 'Only the transfer target may accept or reject an unchanged transfer'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER guard_lead_transfer_update BEFORE UPDATE ON public.lead_transfers
  FOR EACH ROW EXECUTE FUNCTION public.guard_lead_transfer_update();

-- Message attachment references and a race-safe 30 messages/minute database limit.
ALTER TABLE public.room_files ADD COLUMN IF NOT EXISTS message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL;
DROP POLICY IF EXISTS room_files_update_link_own_message ON public.room_files;
CREATE POLICY room_files_update_link_own_message ON public.room_files FOR UPDATE TO authenticated
  USING (uploaded_by = auth.uid())
  WITH CHECK (uploaded_by = auth.uid() AND (message_id IS NULL OR EXISTS (
    SELECT 1 FROM public.messages m WHERE m.id = message_id AND m.room_id = room_files.room_id AND m.sender_id = auth.uid()
  )));
GRANT UPDATE (message_id) ON public.room_files TO authenticated;
CREATE OR REPLACE FUNCTION public.enforce_message_rate_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.sender_id::text, 17));
  SELECT count(*) INTO v_count FROM public.messages
    WHERE sender_id = NEW.sender_id AND created_at > now() - interval '1 minute';
  IF v_count >= 30 THEN RAISE EXCEPTION 'Message rate limit exceeded'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER enforce_message_rate_limit BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_message_rate_limit();

-- Direct table writes cannot bypass lead swap and event invariants; room RPCs remain the write path.
UPDATE storage.buckets SET file_size_limit = 10485760 WHERE id = 'room-files';

CREATE OR REPLACE FUNCTION public.request_report_justification(p_report_id uuid, p_accused_id uuid, p_deadline_hours integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid(); v_justification uuid; v_target_ok boolean;
BEGIN
  IF v_actor IS NULL OR NOT public.has_app_role(v_actor, 'moderator') THEN RAISE EXCEPTION 'Moderator role required'; END IF;
  IF p_deadline_hours NOT BETWEEN 24 AND 168 THEN RAISE EXCEPTION 'Deadline must be between 24 and 168 hours'; END IF;
  SELECT CASE r.target_type
    WHEN 'user' THEN r.target_id = p_accused_id
    WHEN 'request' THEN EXISTS (SELECT 1 FROM public.team_requests tr WHERE tr.id = r.target_id AND tr.lead_id = p_accused_id)
    WHEN 'message' THEN EXISTS (SELECT 1 FROM public.messages m WHERE m.id = r.target_id AND m.sender_id = p_accused_id)
    ELSE false END INTO v_target_ok FROM public.reports r WHERE r.id = p_report_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(v_target_ok, false) THEN RAISE EXCEPTION 'Accused user does not match report target'; END IF;
  UPDATE public.reports SET status = 'under_review', assigned_moderator_id = v_actor, updated_at = now() WHERE id = p_report_id;
  INSERT INTO public.justifications(report_id, accused_id, deadline)
    VALUES (p_report_id, p_accused_id, now() + make_interval(hours => p_deadline_hours)) RETURNING id INTO v_justification;
  INSERT INTO public.notifications(user_id, type, title, body, link)
    VALUES (p_accused_id, 'system_announcement', 'Action required: moderation response requested',
      'A moderator has requested your response to a report.', '/blocked');
  INSERT INTO public.audit_log(actor_id, action, target, metadata)
    VALUES (v_actor, 'justification_requested', 'report:' || p_report_id::text,
      jsonb_build_object('accused_id', p_accused_id, 'deadline_hours', p_deadline_hours));
  RETURN v_justification;
END; $$;

CREATE OR REPLACE FUNCTION public.submit_report_justification(p_justification_id uuid, p_content text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid(); v_report uuid; v_deadline timestamptz;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF length(trim(p_content)) NOT BETWEEN 1 AND 10000 THEN RAISE EXCEPTION 'Invalid justification'; END IF;
  SELECT report_id, deadline INTO v_report, v_deadline FROM public.justifications
    WHERE id = p_justification_id AND accused_id = v_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Justification not found or unauthorized'; END IF;
  IF now() > v_deadline THEN RAISE EXCEPTION 'Justification deadline has passed'; END IF;
  UPDATE public.justifications SET content = trim(p_content) WHERE id = p_justification_id;
  INSERT INTO public.audit_log(actor_id, action, target, metadata)
    VALUES (v_actor, 'justification_submitted', 'justification:' || p_justification_id::text, jsonb_build_object('report_id', v_report));
END; $$;

CREATE OR REPLACE FUNCTION public.submit_moderation_appeal(p_report_id uuid, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid(); v_appeal uuid;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF length(trim(p_reason)) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid appeal reason'; END IF;
  PERFORM 1 FROM public.reports r JOIN public.profiles p ON p.id = v_actor
    WHERE r.id = p_report_id AND r.target_type = 'user' AND r.target_id = v_actor
      AND p.is_blocked AND r.status = 'blocked' FOR UPDATE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Appeal is not available for this account and report'; END IF;
  INSERT INTO public.appeals(report_id, appellant_id, reason, status)
    VALUES (p_report_id, v_actor, trim(p_reason), 'appealed') RETURNING id INTO v_appeal;
  UPDATE public.reports SET status = 'appealed', updated_at = now() WHERE id = p_report_id;
  INSERT INTO public.audit_log(actor_id, action, target, metadata)
    VALUES (v_actor, 'appeal_submitted', 'appeal:' || v_appeal::text, jsonb_build_object('report_id', p_report_id));
  RETURN v_appeal;
END; $$;
CREATE OR REPLACE FUNCTION public.dismiss_moderation_report(p_report_id uuid, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR NOT public.has_app_role(v_actor, 'moderator') THEN RAISE EXCEPTION 'Moderator role required'; END IF;
  UPDATE public.reports SET status = 'dismissed', assigned_moderator_id = v_actor, updated_at = now()
    WHERE id = p_report_id AND status IN ('pending', 'under_review');
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found or already resolved'; END IF;
  INSERT INTO public.audit_log(actor_id, action, target, metadata)
    VALUES (v_actor, 'report_dismissed', 'report:' || p_report_id::text, jsonb_build_object('note', p_note));
END; $$;
REVOKE ALL ON FUNCTION public.request_report_justification(uuid, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_report_justification(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_moderation_appeal(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_report_justification(uuid, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_report_justification(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_moderation_appeal(uuid, text) TO authenticated;
CREATE OR REPLACE FUNCTION public.get_my_restricted_account_context()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid(); v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT jsonb_build_object(
    'is_blocked', p.is_blocked,
    'is_deactivated', p.is_deactivated,
    'justifications', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', j.id, 'deadline', j.deadline) ORDER BY j.deadline)
      FROM public.justifications j
      WHERE j.accused_id = v_actor AND j.content IS NULL AND j.deadline >= now()
    ), '[]'::jsonb),
    'appealable_reports', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'reason', r.reason) ORDER BY r.created_at DESC)
      FROM public.reports r
      WHERE p.is_blocked AND r.target_type = 'user' AND r.target_id = v_actor AND r.status = 'blocked'
        AND NOT EXISTS (SELECT 1 FROM public.appeals a WHERE a.report_id = r.id AND a.appellant_id = v_actor)
    ), '[]'::jsonb)
  ) INTO v_result
  FROM public.profiles p WHERE p.id = v_actor;
  IF v_result IS NULL THEN RAISE EXCEPTION 'Profile not found'; END IF;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.get_my_restricted_account_context() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_restricted_account_context() TO authenticated;
REVOKE ALL ON FUNCTION public.dismiss_moderation_report(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dismiss_moderation_report(uuid, text) TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.appeals FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.justifications FROM anon, authenticated;
DROP POLICY IF EXISTS reports_update_mod ON public.reports;
REVOKE INSERT, UPDATE, DELETE ON public.reports FROM anon, authenticated;

-- Task attachment DML follows the same task-board permission as task edits.
DROP POLICY IF EXISTS task_attachments_insert_members ON public.task_attachments;
DROP POLICY IF EXISTS task_attachments_delete_members ON public.task_attachments;
CREATE POLICY task_attachments_insert_editors ON public.task_attachments FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.tasks t JOIN public.room_members rm ON rm.room_id = t.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_edit_tasks)
    WHERE t.id = task_attachments.task_id));
CREATE POLICY task_attachments_delete_editors ON public.task_attachments FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t JOIN public.room_members rm ON rm.room_id = t.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_edit_tasks)
    WHERE t.id = task_attachments.task_id));

-- Room creation runs only through caller-bound invite/closure procedures.
ALTER FUNCTION public.create_room_if_ready(uuid) SECURITY DEFINER;
ALTER FUNCTION public.create_room_if_ready(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.close_request(uuid, uuid) RENAME TO close_request_unchecked;
ALTER FUNCTION public.accept_invite(uuid) RENAME TO accept_invite_unchecked;
REVOKE ALL ON FUNCTION public.create_room_if_ready(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_request_unchecked(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_invite_unchecked(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.close_request(p_request_id uuid, p_lead_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_lead_id OR NOT public.is_active_profile(auth.uid()) OR NOT EXISTS (
    SELECT 1 FROM public.team_requests WHERE id = p_request_id AND lead_id = auth.uid()
  ) THEN RAISE EXCEPTION 'Request lead required'; END IF;
  RETURN public.close_request_unchecked(p_request_id, p_lead_id);
END; $$;

CREATE OR REPLACE FUNCTION public.accept_invite(p_application_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) OR NOT EXISTS (
    SELECT 1 FROM public.applications WHERE id = p_application_id AND applicant_id = auth.uid()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite belongs to another user');
  END IF;
  RETURN public.accept_invite_unchecked(p_application_id);
END; $$;
REVOKE ALL ON FUNCTION public.close_request(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_request(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_invite(uuid) TO authenticated;

-- Align cleanup and fallback paths with the caller permissions enforced by actions.
DROP POLICY IF EXISTS tasks_delete_authorized ON public.tasks;
CREATE POLICY tasks_delete_authorized ON public.tasks FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = tasks.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_edit_tasks)));

DROP POLICY IF EXISTS milestones_delete_authorized ON public.milestones;
CREATE POLICY milestones_delete_authorized ON public.milestones FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = milestones.room_id
    AND rm.user_id = auth.uid() AND rm.status = 'active' AND (rm.role = 'lead' OR rm.can_set_deadlines)));

DROP POLICY IF EXISTS messages_delete_own ON public.messages;
CREATE POLICY messages_delete_own ON public.messages FOR DELETE TO authenticated
  USING (sender_id = auth.uid() AND is_room_member(room_id, auth.uid()));

DROP POLICY IF EXISTS applications_delete_applicant ON public.applications;
CREATE POLICY applications_delete_applicant ON public.applications FOR DELETE TO authenticated
  USING (applicant_id = auth.uid());

DROP POLICY IF EXISTS rooms_update_lead_swap ON public.rooms;
CREATE POLICY rooms_update_lead_swap ON public.rooms FOR UPDATE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.room_id = rooms.id
      AND rm.user_id = auth.uid() AND rm.role = 'lead' AND rm.status = 'active')
    OR EXISTS (SELECT 1 FROM public.lead_transfers lt WHERE lt.room_id = rooms.id
      AND lt.target_lead_id = auth.uid() AND lt.status = 'selected')
  )
  WITH CHECK (
    (lead_id = auth.uid() AND EXISTS (SELECT 1 FROM public.lead_transfers lt WHERE lt.room_id = rooms.id
      AND lt.target_lead_id = auth.uid() AND lt.status = 'selected'))
    OR EXISTS (SELECT 1 FROM public.lead_transfers lt WHERE lt.room_id = rooms.id
      AND lt.current_lead_id = auth.uid() AND lt.target_lead_id = rooms.lead_id AND lt.status = 'applied')
  );
GRANT UPDATE (lead_id, updated_at) ON public.rooms TO authenticated;

REVOKE ALL ON FUNCTION public.raise_headcount(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raise_headcount(uuid, integer) TO authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.team_requests
    WHERE min_capacity < 1 OR max_capacity > 10 OR min_capacity > max_capacity
      OR headcount < min_capacity OR headcount > max_capacity
  ) THEN
    RAISE EXCEPTION 'Resolve inconsistent team request capacity values before applying this schema';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.team_requests'::regclass
      AND conname = 'team_requests_capacity_consistency'
  ) THEN
    ALTER TABLE public.team_requests
      ADD CONSTRAINT team_requests_capacity_consistency
      CHECK (min_capacity >= 1 AND min_capacity <= headcount
        AND headcount <= max_capacity AND max_capacity <= 10);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_team_member(
  p_request_id uuid,
  p_application_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_application public.applications%ROWTYPE;
  v_request public.team_requests%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_member_id uuid;
  v_reason text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  v_reason := btrim(p_reason);
  IF v_reason IS NULL OR length(v_reason) NOT BETWEEN 10 AND 500 THEN
    RETURN jsonb_build_object('success', false, 'error', 'A written reason of 10 to 500 characters is required.');
  END IF;

  SELECT * INTO v_application
  FROM public.applications
  WHERE id = p_application_id AND request_id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  IF v_application.status <> 'accepted' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only accepted members can be replaced.');
  END IF;

  SELECT * INTO v_request FROM public.team_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team request not found.');
  END IF;
  IF v_request.lead_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the project lead can remove or replace members.');
  END IF;

  IF v_request.room_id IS NOT NULL THEN
    SELECT * INTO v_room FROM public.rooms WHERE id = v_request.room_id FOR UPDATE;
  ELSE
    SELECT * INTO v_room
    FROM public.rooms
    WHERE initial_request_id = p_request_id
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF FOUND THEN
    IF v_room.lead_id <> auth.uid() THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only the current project room lead can replace a member.');
    END IF;
    IF v_application.applicant_id = v_room.lead_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'The project lead cannot be removed.');
    END IF;

    UPDATE public.room_members
    SET status = 'removed', removed_reason = v_reason, updated_at = NOW()
    WHERE room_id = v_room.id AND user_id = v_application.applicant_id AND status = 'active'
    RETURNING id INTO v_member_id;

    IF FOUND THEN
      INSERT INTO public.room_events (room_id, actor_id, event_type, metadata)
      VALUES (v_room.id, auth.uid(), 'member_removed',
        jsonb_build_object('target_user_id', v_application.applicant_id, 'reason', v_reason));
    END IF;
  END IF;

  UPDATE public.applications
  SET status = 'withdrawn', updated_at = NOW()
  WHERE id = p_application_id;
  IF v_request.status = 'full' THEN
    UPDATE public.team_requests SET status = 'open', updated_at = NOW() WHERE id = p_request_id;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (
    v_application.applicant_id,
    'member_replaced',
    'Team Membership Update',
    'You were removed from "' || v_request.title || '". Reason: ' || v_reason,
    '/rooms'
  );
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (auth.uid(), 'member.replaced', p_application_id::text,
    jsonb_build_object('request_id', p_request_id, 'member_id', v_application.applicant_id, 'reason', v_reason));
  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.reopen_follow_up_request(
  p_room_id uuid,
  p_role_needed text,
  p_description text,
  p_extra_headcount integer,
  p_tags text[] DEFAULT NULL,
  p_filter_years integer[] DEFAULT NULL,
  p_filter_departments text[] DEFAULT NULL,
  p_filter_genders gender_enum[] DEFAULT NULL,
  p_resume_required boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
  v_request public.team_requests%ROWTYPE;
  v_accepted_count integer;
  v_active_member_count integer;
  v_new_headcount integer;
  v_academic_year integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  IF p_extra_headcount IS NULL OR p_extra_headcount NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Extra people needed must be a whole number between 1 and 10.');
  END IF;
  IF p_role_needed IS NULL OR length(btrim(p_role_needed)) NOT BETWEEN 3 AND 100 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Role needed must be between 3 and 100 characters.');
  END IF;
  IF p_description IS NULL OR length(btrim(p_description)) NOT BETWEEN 15 AND 2000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Project description must be between 15 and 2000 characters.');
  END IF;
  IF p_tags IS NOT NULL AND (
    cardinality(p_tags) > 10 OR EXISTS (
      SELECT 1 FROM unnest(p_tags) AS items(tag)
      WHERE tag IS NULL OR length(btrim(tag)) NOT BETWEEN 1 AND 30
    )
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Skill tags must contain at most 10 values of 1 to 30 characters.');
  END IF;
  IF p_filter_years IS NOT NULL AND cardinality(p_filter_years) > 4 THEN
    RETURN jsonb_build_object('success', false, 'error', 'One or more selected study years are invalid.');
  END IF;
  IF p_filter_departments IS NOT NULL AND (
    cardinality(p_filter_departments) > 10 OR EXISTS (
      SELECT 1 FROM unnest(p_filter_departments) AS items(department)
      WHERE department IS NULL OR lower(department) NOT IN (
        'cse', 'it', 'aids', 'ece', 'eee', 'mech', 'bme', 'biotech', 'civil', 'csbs'
      )
    )
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'One or more selected departments are invalid.');
  END IF;
  IF p_filter_genders IS NOT NULL AND (
    cardinality(p_filter_genders) > 2 OR EXISTS (
      SELECT 1 FROM unnest(p_filter_genders) AS items(gender_value)
      WHERE gender_value IS NULL OR gender_value NOT IN ('female', 'male')
    )
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'One or more selected gender filters are invalid.');
  END IF;

  v_academic_year := extract(year FROM CURRENT_DATE)::integer;
  IF extract(month FROM CURRENT_DATE)::integer < 6 THEN
    v_academic_year := v_academic_year - 1;
  END IF;
  IF p_filter_years IS NOT NULL AND EXISTS (
    SELECT 1 FROM unnest(p_filter_years) AS items(year_value)
    WHERE year_value IS NULL OR year_value < v_academic_year - 3 OR year_value > v_academic_year
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'One or more selected study years are invalid.');
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target project room not found.');
  END IF;
  IF v_room.lead_id <> auth.uid() OR v_room.initial_request_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the original project lead can reopen this request.');
  END IF;

  SELECT * INTO v_request
  FROM public.team_requests
  WHERE id = v_room.initial_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Original project request not found.');
  END IF;
  IF v_request.lead_id <> auth.uid() OR v_request.status <> 'closed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Close the previous request before publishing a follow-up.');
  END IF;
  IF v_request.room_id IS NOT NULL AND v_request.room_id <> p_room_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'This request is linked to a different project room.');
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.lead_id <> auth.uid() OR v_room.initial_request_id <> v_request.id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Project room changed while publishing the follow-up.');
  END IF;

  SELECT count(*) INTO v_accepted_count
  FROM public.applications WHERE request_id = v_request.id AND status = 'accepted';
  SELECT count(*) INTO v_active_member_count
  FROM public.room_members
  WHERE room_id = p_room_id AND status = 'active' AND role = 'member';
  v_new_headcount := greatest(v_request.min_capacity, v_accepted_count, v_active_member_count) + p_extra_headcount;
  IF v_new_headcount > 10 THEN
    RETURN jsonb_build_object('success', false, 'error', 'A team request cannot exceed 10 members, including current team members.');
  END IF;

  UPDATE public.team_requests
  SET status = 'closed', closed_at = NOW(), updated_at = NOW()
  WHERE room_id = p_room_id AND id <> v_request.id AND status = 'open';
  UPDATE public.team_requests
  SET room_id = p_room_id,
      description = btrim(p_description),
      role_needed = btrim(p_role_needed),
      headcount = v_new_headcount,
      min_capacity = v_request.min_capacity,
      max_capacity = v_new_headcount,
      tags = COALESCE(p_tags, tags),
      filter_years = COALESCE(p_filter_years, filter_years),
      filter_departments = CASE
        WHEN p_filter_departments IS NULL THEN filter_departments
        ELSE ARRAY(SELECT DISTINCT lower(btrim(department))
          FROM unnest(p_filter_departments) AS items(department))
      END,
      filter_genders = COALESCE(p_filter_genders, filter_genders),
      resume_required = COALESCE(p_resume_required, resume_required),
      status = 'open',
      closed_at = NULL,
      updated_at = NOW()
  WHERE id = v_request.id
  RETURNING * INTO v_request;

  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (auth.uid(), 'request.followup_reopened', v_request.id::text,
    jsonb_build_object('room_id', p_room_id, 'extra_headcount', p_extra_headcount,
      'role_needed', btrim(p_role_needed), 'reused_request', true));
  RETURN jsonb_build_object('success', true, 'request', to_jsonb(v_request));
END;
$$;

REVOKE ALL ON FUNCTION public.replace_team_member(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_team_member(uuid, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.reopen_follow_up_request(uuid, text, text, integer, text[], integer[], text[], gender_enum[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_follow_up_request(uuid, text, text, integer, text[], integer[], text[], gender_enum[], boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_application(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_application record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  SELECT
    app.id,
    app.applicant_id,
    app.status,
    request.id AS request_id,
    request.lead_id,
    request.title
  INTO v_application
  FROM public.applications AS app
  JOIN public.team_requests AS request ON request.id = app.request_id
  WHERE app.id = p_application_id
  FOR UPDATE OF app;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found or unauthorized.');
  END IF;
  IF v_application.applicant_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found or unauthorized.');
  END IF;
  IF v_application.status = 'accepted' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Accepted members must leave the project room; they can delete their files separately.'
    );
  END IF;

  DELETE FROM public.applications WHERE id = p_application_id;
  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (
    v_application.lead_id,
    'application_withdrawn',
    'Applicant Withdrew',
    'An applicant withdrew from "' || v_application.title || '".',
    '/requests/' || v_application.request_id::text
  );
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (
    auth.uid(),
    'application.withdrawn',
    p_application_id::text,
    jsonb_build_object('request_id', v_application.request_id)
  );
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_application(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_application(uuid) TO authenticated;

UPDATE public.applications
SET expires_at = created_at + interval '48 hours'
WHERE status = 'selected' AND expires_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_applications_selected_expires_at
  ON public.applications (expires_at)
  WHERE status = 'selected';

DROP POLICY IF EXISTS applications_update_applicant_or_lead ON public.applications;
REVOKE UPDATE ON public.applications FROM PUBLIC, authenticated, anon;
DROP POLICY IF EXISTS applications_delete_applicant ON public.applications;
REVOKE DELETE ON public.applications FROM PUBLIC, authenticated, anon;

CREATE OR REPLACE FUNCTION public.select_application_invite(
  p_application_id uuid,
  p_expiry_hours integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request_id uuid;
  v_request public.team_requests%ROWTYPE;
  v_application public.applications%ROWTYPE;
  v_accepted_count integer;
  v_pending_count integer;
  v_expires_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  IF p_expiry_hours IS NULL OR p_expiry_hours < 1 OR p_expiry_hours > 336 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite expiry must be between 1 and 336 hours.');
  END IF;

  SELECT request_id INTO v_request_id
  FROM public.applications
  WHERE id = p_application_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  SELECT * INTO v_request FROM public.team_requests
  WHERE id = v_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team request not found.');
  END IF;
  SELECT * INTO v_application FROM public.applications
  WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND OR v_application.request_id <> v_request.id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  IF v_request.lead_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the project lead can select applicants.');
  END IF;
  IF v_request.status <> 'open' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitations can only be sent for open requests.');
  END IF;
  IF v_application.status NOT IN ('applied', 'waitlisted') THEN
    RETURN jsonb_build_object('success', false, 'error', 'This application is not eligible for an invitation.');
  END IF;

  SELECT
    (count(*) FILTER (WHERE status = 'accepted'))::integer,
    (count(*) FILTER (WHERE status = 'selected' AND expires_at > now()))::integer
  INTO v_accepted_count, v_pending_count
  FROM public.applications
  WHERE request_id = v_request.id;
  IF v_accepted_count + v_pending_count >= v_request.headcount THEN
    RETURN jsonb_build_object('success', false, 'error', 'There are no unreserved invitation slots available.');
  END IF;

  v_expires_at := now() + make_interval(hours => p_expiry_hours);
  UPDATE public.applications
  SET status = 'selected', expires_at = v_expires_at, updated_at = now()
  WHERE id = v_application.id;
  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (
    v_application.applicant_id,
    'selection_invite',
    'Team Invite Received!',
    format('You have been selected to join "%s" as %s. Please respond within %s hours.',
      v_request.title, v_request.role_needed, p_expiry_hours),
    '/inbox'
  );
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (
    auth.uid(),
    'application.selected',
    v_application.id::text,
    jsonb_build_object(
      'request_id', v_request.id,
      'applicant_id', v_application.applicant_id,
      'expiry_hours', p_expiry_hours,
      'expires_at', v_expires_at
    )
  );
  RETURN jsonb_build_object(
    'success', true,
    'applicant_id', v_application.applicant_id,
    'request_id', v_request.id,
    'project_title', v_request.title,
    'role_needed', v_request.role_needed,
    'expires_at', v_expires_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.select_application_invite(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.select_application_invite(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.transition_lead_application(p_application_id uuid, p_transition text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request_id uuid;
  v_request public.team_requests%ROWTYPE;
  v_application public.applications%ROWTYPE;
  v_new_status public.application_status_enum;
  v_notification_type text;
  v_notification_title text;
  v_action text;
  v_body text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  IF p_transition IS NULL OR p_transition NOT IN ('reject', 'waitlist') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unsupported application transition.');
  END IF;

  SELECT request_id INTO v_request_id FROM public.applications WHERE id = p_application_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  SELECT * INTO v_request FROM public.team_requests WHERE id = v_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team request not found.');
  END IF;
  SELECT * INTO v_application FROM public.applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND OR v_application.request_id <> v_request.id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  IF v_request.lead_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the project lead can update applicants.');
  END IF;

  IF p_transition = 'reject' THEN
    IF v_application.status NOT IN ('applied', 'waitlisted') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only pending or waitlisted applications can be rejected.');
    END IF;
    v_new_status := 'rejected';
    v_notification_type := 'application_rejected';
    v_notification_title := 'Application Update';
    v_action := 'application.rejected';
    v_body := format('Your application to "%s" was not selected.', v_request.title);
  ELSE
    IF v_application.status <> 'applied' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only applications under review can be waitlisted.');
    END IF;
    v_new_status := 'waitlisted';
    v_notification_type := 'application_waitlisted';
    v_notification_title := 'Application Waitlisted';
    v_action := 'application.waitlisted';
    v_body := format('Your application to "%s" has been placed on the waitlist.', v_request.title);
  END IF;

  UPDATE public.applications SET status = v_new_status, updated_at = now()
  WHERE id = v_application.id;
  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (
    v_application.applicant_id, v_notification_type, v_notification_title, v_body,
    '/requests/' || v_request.id::text
  );
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (
    auth.uid(), v_action, v_application.id::text,
    jsonb_build_object('request_id', v_request.id, 'applicant_id', v_application.applicant_id)
  );
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.transition_lead_application(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_lead_application(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_application_invite(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request_id uuid;
  v_request public.team_requests%ROWTYPE;
  v_application public.applications%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  SELECT request_id INTO v_request_id FROM public.applications WHERE id = p_application_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  SELECT * INTO v_request FROM public.team_requests WHERE id = v_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team request not found.');
  END IF;
  SELECT * INTO v_application FROM public.applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND OR v_application.request_id <> v_request.id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  IF v_request.lead_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the project lead can cancel this invitation.');
  END IF;
  IF v_application.status <> 'selected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only pending invitations can be cancelled.');
  END IF;

  UPDATE public.applications
  SET status = 'revoked', expires_at = now(), updated_at = now()
  WHERE id = v_application.id;
  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (
    v_application.applicant_id, 'invite_revoked', 'Team Invitation Cancelled',
    format('Your invitation to join "%s" was cancelled by the project lead.', v_request.title),
    '/requests/' || v_request.id::text
  );
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (
    auth.uid(), 'invite.revoked', v_application.id::text,
    jsonb_build_object('request_id', v_request.id, 'applicant_id', v_application.applicant_id)
  );
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_application_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_application_invite(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_invite(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request_id uuid;
  v_request public.team_requests%ROWTYPE;
  v_application public.applications%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  SELECT request_id INTO v_request_id FROM public.applications WHERE id = p_application_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite not found.');
  END IF;
  SELECT * INTO v_request FROM public.team_requests WHERE id = v_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite not found.');
  END IF;
  SELECT * INTO v_application FROM public.applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND OR v_application.request_id <> v_request.id
    OR v_application.applicant_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite not found or unauthorized.');
  END IF;
  IF v_application.status <> 'selected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite is no longer pending.');
  END IF;

  IF v_application.expires_at IS NULL OR v_application.expires_at <= now() THEN
    UPDATE public.applications SET status = 'expired', updated_at = now() WHERE id = v_application.id;
    INSERT INTO public.notifications (user_id, type, title, body, link)
    VALUES (v_request.lead_id, 'invite_expired', 'Team Invite Expired',
      'A pending invitation expired without response.', '/requests/' || v_request.id::text);
    INSERT INTO public.audit_log (actor_id, action, target, metadata)
    VALUES (auth.uid(), 'invite.expired', v_application.id::text,
      jsonb_build_object('request_id', v_request.id, 'applicant_id', v_application.applicant_id));
    RETURN jsonb_build_object('success', false, 'error', 'This invite has expired.');
  END IF;

  UPDATE public.applications SET status = 'declined', updated_at = now() WHERE id = v_application.id;
  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (v_request.lead_id, 'invite_declined', 'Invite Declined',
    'A candidate declined your invite to join "' || v_request.title || '".',
    '/requests/' || v_request.id::text);
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (auth.uid(), 'invite.declined', v_application.id::text,
    jsonb_build_object('request_id', v_request.id));
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.decline_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_invite(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reactivate_withdrawn_application(p_application_id uuid, p_note text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request_id uuid;
  v_request public.team_requests%ROWTYPE;
  v_application public.applications%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RAISE EXCEPTION 'Active applicant required';
  END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 500 THEN
    RAISE EXCEPTION 'Application note cannot exceed 500 characters';
  END IF;
  SELECT request_id INTO v_request_id FROM public.applications WHERE id = p_application_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  SELECT * INTO v_request FROM public.team_requests WHERE id = v_request_id FOR UPDATE;
  IF NOT FOUND OR v_request.status <> 'open' OR v_request.lead_id = auth.uid()
    OR NOT public.can_view_request(v_request.id, auth.uid()) THEN
    RAISE EXCEPTION 'This request is no longer accepting applications';
  END IF;
  SELECT * INTO v_application FROM public.applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND OR v_application.request_id <> v_request.id
    OR v_application.applicant_id <> auth.uid() OR v_application.status <> 'withdrawn' THEN
    RAISE EXCEPTION 'This application changed before it could be resubmitted';
  END IF;
  UPDATE public.applications
  SET note = p_note, status = 'applied', expires_at = NULL, updated_at = now()
  WHERE id = v_application.id;
  RETURN v_application.id;
END;
$$;
REVOKE ALL ON FUNCTION public.reactivate_withdrawn_application(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reactivate_withdrawn_application(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_invite_unchecked(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request_id uuid;
  v_application public.applications%ROWTYPE;
  v_request public.team_requests%ROWTYPE;
  v_accepted_count integer;
  v_room_id uuid;
  v_member record;
BEGIN
  SELECT request_id INTO v_request_id FROM public.applications WHERE id = p_application_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  SELECT * INTO v_request FROM public.team_requests WHERE id = v_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team request not found.');
  END IF;
  SELECT * INTO v_application FROM public.applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND OR v_application.request_id <> v_request.id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;
  IF v_application.status <> 'selected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite is not in selected state.');
  END IF;
  IF v_request.status = 'closed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This request is closed and can no longer accept invitations.');
  END IF;

  IF v_application.expires_at IS NULL OR v_application.expires_at <= now() THEN
    UPDATE public.applications SET status = 'expired', updated_at = now() WHERE id = v_application.id;
    INSERT INTO public.notifications (user_id, type, title, body, link)
    VALUES (v_request.lead_id, 'invite_expired', 'Team Invite Expired',
      'A pending invitation expired without response.', '/requests/' || v_request.id::text);
    INSERT INTO public.audit_log (actor_id, action, target, metadata)
    VALUES (auth.uid(), 'invite.expired', v_application.id::text,
      jsonb_build_object('request_id', v_request.id, 'applicant_id', v_application.applicant_id));
    RETURN jsonb_build_object('success', false, 'error', 'Invite has expired.');
  END IF;

  SELECT count(*)::integer INTO v_accepted_count
  FROM public.applications
  WHERE request_id = v_request.id AND status = 'accepted';
  IF v_accepted_count >= v_request.headcount THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team is already full.');
  END IF;

  UPDATE public.applications SET status = 'accepted', updated_at = now()
  WHERE id = v_application.id;
  v_accepted_count := v_accepted_count + 1;
  IF v_accepted_count >= v_request.headcount THEN
    UPDATE public.team_requests SET status = 'full', updated_at = now() WHERE id = v_request.id;
    v_room_id := public.create_room_if_ready(v_request.id);
  ELSIF v_request.room_id IS NOT NULL THEN
    v_room_id := public.create_room_if_ready(v_request.id);
  END IF;

  IF v_room_id IS NOT NULL THEN
    INSERT INTO public.room_members (
      room_id, user_id, role, status, can_edit_tasks, can_set_deadlines, can_invite_mentors
    )
    VALUES (v_room_id, v_application.applicant_id, 'member', 'active', false, false, false)
    ON CONFLICT (room_id, user_id) DO UPDATE
    SET role = 'member',
        status = 'active',
        removed_reason = NULL,
        updated_at = now();
    IF v_request.room_id IS NOT NULL THEN
      FOR v_member IN
        SELECT user_id FROM public.room_members
        WHERE room_id = v_room_id AND user_id <> v_application.applicant_id
      LOOP
        INSERT INTO public.notifications (user_id, type, title, body, link)
        VALUES (
          v_member.user_id, 'room_member_joined', 'New Team Member Joined!',
          'A new teammate has joined your project room from a follow-up request.',
          '/rooms/' || v_room_id::text
        );
      END LOOP;
    END IF;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (v_request.lead_id, 'invite_accepted', 'Invite Accepted!',
    'A candidate has accepted your invitation to join "' || v_request.title || '".',
    '/requests/' || v_request.id::text);
  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (auth.uid(), 'invite.accepted', v_application.id::text,
    jsonb_build_object('request_id', v_request.id, 'room_id', v_room_id));
  RETURN jsonb_build_object('success', true, 'room_id', v_room_id);
END;
$$;
REVOKE ALL ON FUNCTION public.accept_invite_unchecked(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.accept_invite(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) OR NOT EXISTS (
    SELECT 1 FROM public.applications WHERE id = p_application_id AND applicant_id = auth.uid()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invite belongs to another user or account is restricted.');
  END IF;
  RETURN public.accept_invite_unchecked(p_application_id);
END;
$$;
REVOKE ALL ON FUNCTION public.accept_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_invite(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.expire_pending_application_invites()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invite record;
  v_expired_count integer := 0;
BEGIN
  FOR v_invite IN
    SELECT app.id, app.request_id, app.applicant_id, request.lead_id, request.title
    FROM public.applications AS app
    JOIN public.team_requests AS request ON request.id = app.request_id
    WHERE app.status = 'selected' AND app.expires_at <= now()
    ORDER BY app.expires_at, app.id
    LIMIT 500
    FOR UPDATE OF app SKIP LOCKED
  LOOP
    UPDATE public.applications SET status = 'expired', updated_at = now()
    WHERE id = v_invite.id AND status = 'selected' AND expires_at <= now();
    IF FOUND THEN
      INSERT INTO public.notifications (user_id, type, title, body, link)
      VALUES (v_invite.lead_id, 'invite_expired', 'Team Invite Expired',
        format('A pending invitation for "%s" expired without response.', v_invite.title),
        '/requests/' || v_invite.request_id::text);
      INSERT INTO public.audit_log (actor_id, action, target, metadata)
      VALUES (NULL, 'invite.expired', v_invite.id::text,
        jsonb_build_object(
          'request_id', v_invite.request_id,
          'applicant_id', v_invite.applicant_id,
          'expired_at', now()
        ));
      v_expired_count := v_expired_count + 1;
    END IF;
  END LOOP;
  RETURN v_expired_count;
END;
$$;
REVOKE ALL ON FUNCTION public.expire_pending_application_invites() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_pending_application_invites() TO service_role;

CREATE OR REPLACE FUNCTION public.delete_project_room(p_room_id uuid, p_confirmation text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
  v_request public.team_requests%ROWTYPE;
  v_applicant_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Project room not found.');
  END IF;
  IF v_room.lead_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the team lead can delete this room.');
  END IF;

  SELECT * INTO v_request
  FROM public.team_requests
  WHERE id = v_room.request_id
  FOR UPDATE;
  IF NOT FOUND OR v_request.lead_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'The room and its original request have inconsistent ownership.');
  END IF;
  IF p_confirmation IS NULL OR lower(btrim(p_confirmation)) <> lower(btrim(v_request.title)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Type the project title to confirm room deletion.');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.team_requests
    WHERE room_id = p_room_id AND id <> v_request.id
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Delete linked follow-up requests before deleting this project room.');
  END IF;

  FOR v_applicant_id IN
    UPDATE public.applications
    SET status = 'revoked', expires_at = NULL, updated_at = now()
    WHERE request_id = v_request.id AND status = 'selected'
    RETURNING applicant_id
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, link)
    VALUES (
      v_applicant_id,
      'invite_revoked',
      'Team Invitation Cancelled',
      'The project room is being deleted and its pending invitation was cancelled.',
      '/requests/' || v_request.id::text
    );
  END LOOP;

  INSERT INTO public.notifications (user_id, type, title, body, link)
  SELECT
    rm.user_id,
    'room_deleted',
    'Project Room Deleted',
    'The project room for "' || v_request.title || '" was deleted and its request was closed.',
    '/requests/' || v_request.id::text
  FROM public.room_members rm
  WHERE rm.room_id = p_room_id AND rm.status = 'active' AND rm.user_id <> auth.uid();

  UPDATE public.team_requests
  SET room_id = NULL,
      status = 'closed',
      closed_at = coalesce(closed_at, now()),
      updated_at = now()
  WHERE id = v_request.id;

  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (
    auth.uid(),
    'room.deleted',
    p_room_id::text,
    jsonb_build_object('request_id', v_request.id)
  );

  DELETE FROM public.rooms WHERE id = p_room_id;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.delete_project_room(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_project_room(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_team_request(p_request_id uuid, p_confirmation text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.team_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_profile(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  SELECT * INTO v_request FROM public.team_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Team request not found.');
  END IF;
  IF v_request.lead_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the team lead can delete this request.');
  END IF;
  IF p_confirmation IS NULL OR lower(btrim(p_confirmation)) <> lower(btrim(v_request.title)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Type the team request title to confirm deletion.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.rooms WHERE request_id = p_request_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Delete the project room first. This keeps its collaboration data from being removed with the request.');
  END IF;

  INSERT INTO public.audit_log (actor_id, action, target, metadata)
  VALUES (
    auth.uid(),
    'request.deleted',
    p_request_id::text,
    jsonb_build_object('status', v_request.status)
  );
  DELETE FROM public.team_requests WHERE id = p_request_id;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.delete_team_request(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_team_request(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.prevent_request_delete_with_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.rooms WHERE request_id = OLD.id) THEN
    RAISE EXCEPTION 'Delete the project room first. This keeps its collaboration data from being removed with the request.';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS prevent_request_delete_with_room ON public.team_requests;
CREATE TRIGGER prevent_request_delete_with_room
BEFORE DELETE ON public.team_requests
FOR EACH ROW EXECUTE FUNCTION public.prevent_request_delete_with_room();

INSERT INTO public.room_members (
  room_id, user_id, role, status,
  can_edit_tasks, can_set_deadlines, can_invite_mentors
)
SELECT r.id, r.lead_id, 'lead', 'active', true, true, true
FROM public.rooms r
WHERE public.is_active_profile(r.lead_id)
ON CONFLICT (room_id, user_id) DO UPDATE
SET role = 'lead',
    status = 'active',
    can_edit_tasks = true,
    can_set_deadlines = true,
    can_invite_mentors = true,
    removed_reason = NULL,
    updated_at = now();

REVOKE DELETE ON public.rooms, public.team_requests FROM authenticated;

NOTIFY pgrst, 'reload schema';
