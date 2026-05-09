export type MemberRole = "leader" | "member";

export type Group = {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
};

export type GroupMember = {
  id: string;
  group_id: string;
  user_id: string;
  role: MemberRole;
  created_at: string;
  email?: string | null;
};

export type Task = {
  id: string;
  group_id: string;
  title: string;
  description: string | null;
  task_date: string;
  due_time: string | null;
  assignee_id: string | null;
  completed: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
  assignee_email?: string | null;
};

export type Invite = {
  id: string;
  group_id: string;
  email: string;
  status: "pending" | "accepted";
  invited_by: string;
  created_at: string;
};

export type Resource = {
  id: string;
  group_id: string;
  name: string;
  file_path: string;
  file_type: string | null;
  file_size: number | null;
  uploaded_by: string;
  created_at: string;
  uploader_email?: string | null;
};
