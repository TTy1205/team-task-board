import { supabase } from "../lib/supabase";
import type { Group, GroupMember, Invite, Resource, Task } from "../types";

const resourceBucket = "team-resources";

export async function loadCurrentMembership(userId: string) {
  const { data, error } = await supabase
    .from("group_members")
    .select("*, groups(*)")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  return {
    membership: {
      id: data.id,
      group_id: data.group_id,
      user_id: data.user_id,
      role: data.role,
      created_at: data.created_at,
      email: data.email,
    } as GroupMember,
    group: data.groups as Group,
  };
}

export async function createGroup(name: string, userId: string, email: string | null) {
  const groupId = crypto.randomUUID();
  const { error: groupError } = await supabase.from("groups").insert({
    id: groupId,
    name,
    created_by: userId,
  });

  if (groupError) throw groupError;

  const { error: memberError } = await supabase.from("group_members").insert({
    group_id: groupId,
    user_id: userId,
    role: "leader",
    email,
  });

  if (memberError) throw memberError;
  return {
    id: groupId,
    name,
    created_by: userId,
    created_at: new Date().toISOString(),
  } as Group;
}

export async function acceptPendingInvite(userId: string, email: string | null) {
  if (!email) return null;

  const { data: invite, error: inviteError } = await supabase
    .from("member_invites")
    .select("*")
    .ilike("email", email)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (inviteError) throw inviteError;
  if (!invite) return null;

  const { error: memberError } = await supabase.from("group_members").insert({
    group_id: invite.group_id,
    user_id: userId,
    role: "member",
    email,
  });

  if (memberError) throw memberError;

  const { error: updateError } = await supabase
    .from("member_invites")
    .update({ status: "accepted" })
    .eq("id", invite.id);

  if (updateError) throw updateError;
  return invite as Invite;
}

export async function loadTasksByDate(groupId: string, taskDate: string) {
  const { data, error } = await supabase
    .from("tasks_with_assignee")
    .select("*")
    .eq("group_id", groupId)
    .eq("task_date", taskDate)
    .order("due_time", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as Task[];
}

export async function loadMyTasks(groupId: string, userId: string, taskDate?: string) {
  let query = supabase
    .from("tasks_with_assignee")
    .select("*")
    .eq("group_id", groupId)
    .eq("assignee_id", userId)
    .order("task_date", { ascending: true })
    .order("due_time", { ascending: true, nullsFirst: false });

  if (taskDate) query = query.eq("task_date", taskDate);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Task[];
}

export async function createTask(input: {
  groupId: string;
  title: string;
  description: string;
  taskDate: string;
  dueTime: string;
  userId: string;
}) {
  const { error } = await supabase.from("tasks").insert({
    group_id: input.groupId,
    title: input.title,
    description: input.description || null,
    task_date: input.taskDate,
    due_time: input.dueTime || null,
    created_by: input.userId,
  });

  if (error) throw error;
}

export async function claimTask(taskId: string, userId: string) {
  const { error } = await supabase.rpc("claim_task", {
    p_task_id: taskId,
    p_user_id: userId,
  });
  if (error) throw error;
}

export async function toggleTaskCompleted(taskId: string, completed: boolean) {
  const { error } = await supabase.rpc("set_task_completed", {
    p_task_id: taskId,
    p_completed: completed,
  });
  if (error) throw error;
}

export async function inviteMember(groupId: string, email: string, userId: string) {
  const { error } = await supabase.from("member_invites").insert({
    group_id: groupId,
    email: email.trim().toLowerCase(),
    invited_by: userId,
  });

  if (error) throw error;
}

export async function loadMembers(groupId: string) {
  const { data, error } = await supabase
    .from("group_members")
    .select("*")
    .eq("group_id", groupId)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data ?? []) as GroupMember[];
}

export async function loadInvites(groupId: string) {
  const { data, error } = await supabase
    .from("member_invites")
    .select("*")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as Invite[];
}

export async function loadResources(groupId: string) {
  const { data, error } = await supabase
    .from("resources_with_uploader")
    .select("*")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as Resource[];
}

export async function uploadResource(input: {
  groupId: string;
  userId: string;
  file: File;
}) {
  const extension = input.file.name.includes(".")
    ? input.file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()
    : "";
  const filePath = `${input.groupId}/${crypto.randomUUID()}${extension ? `.${extension}` : ""}`;
  const { error: uploadError } = await supabase.storage
    .from(resourceBucket)
    .upload(filePath, input.file, {
      contentType: input.file.type || "application/octet-stream",
      upsert: false,
    });

  if (uploadError) throw uploadError;

  const { error: insertError } = await supabase.from("resources").insert({
    group_id: input.groupId,
    name: input.file.name,
    file_path: filePath,
    file_type: input.file.type || null,
    file_size: input.file.size,
    uploaded_by: input.userId,
  });

  if (insertError) {
    await supabase.storage.from(resourceBucket).remove([filePath]);
    throw insertError;
  }
}

export async function getResourceUrl(filePath: string) {
  const { data, error } = await supabase.storage.from(resourceBucket).createSignedUrl(filePath, 60 * 10, {
    download: true,
  });
  if (error) throw error;
  return data.signedUrl;
}

export async function getResourcePreviewUrl(filePath: string) {
  const { data, error } = await supabase.storage.from(resourceBucket).createSignedUrl(filePath, 60 * 10);
  if (error) throw error;
  return data.signedUrl;
}
