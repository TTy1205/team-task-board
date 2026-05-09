import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  LogOut,
  MailPlus,
  Plus,
  RefreshCw,
  Share2,
  UserRound,
  UsersRound,
} from "lucide-react";
import { hasSupabaseConfig, supabase } from "./lib/supabase";
import {
  acceptPendingInvite,
  claimTask,
  createGroup,
  createTask,
  inviteMember,
  loadCurrentMembership,
  loadInvites,
  loadMembers,
  loadMyTasks,
  loadResources,
  loadTasksByDate,
  toggleTaskCompleted,
  uploadResource,
  getResourceUrl,
  getResourcePreviewUrl,
} from "./services/teamTasks";
import type { Group, GroupMember, Invite, Resource, Task } from "./types";

type ViewState = "loading" | "signed-out" | "needs-group" | "ready";
type ResourceWithPreview = Resource & { previewUrl?: string };

const today = () => new Date().toISOString().slice(0, 10);
const inviteEmailParam = "inviteEmail";

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return fallback;
}

function formatDate(date: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date(`${date}T00:00:00`));
}

function formatTime(time: string | null) {
  if (!time) return "不限时间";
  return time.slice(0, 5);
}

export function App() {
  const appRef = useRef<HTMLElement | null>(null);
  const initialInviteEmail = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get(inviteEmailParam) ?? "";
  }, []);
  const [session, setSession] = useState<Session | null>(null);
  const [viewState, setViewState] = useState<ViewState>("loading");
  const [group, setGroup] = useState<Group | null>(null);
  const [membership, setMembership] = useState<GroupMember | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [myTasks, setMyTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [resources, setResources] = useState<ResourceWithPreview[]>([]);
  const [selectedDate, setSelectedDate] = useState(today());
  const [message, setMessage] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const user = session?.user ?? null;
  const isLeader = membership?.role === "leader";

  async function loadResourcesWithPreviews(groupId: string) {
    const loadedResources = await loadResources(groupId);
    return Promise.all(
      loadedResources.map(async (resource) => {
        if (!isPreviewableImage(resource)) return resource;
        try {
          return {
            ...resource,
            previewUrl: await getResourcePreviewUrl(resource.file_path),
          };
        } catch {
          return resource;
        }
      }),
    );
  }

  useEffect(() => {
    const root = appRef.current ?? document.documentElement;

    function handlePointerMove(event: PointerEvent) {
      root.style.setProperty("--spotlight-x", `${event.clientX}px`);
      root.style.setProperty("--spotlight-y", `${event.clientY}px`);
    }

    window.addEventListener("pointermove", handlePointerMove);
    return () => window.removeEventListener("pointermove", handlePointerMove);
  }, []);

  const refreshWorkspace = useCallback(
    async (currentUser: User | null) => {
      if (!currentUser) {
        setViewState("signed-out");
        return;
      }

      setIsRefreshing(true);
      try {
        let current = await loadCurrentMembership(currentUser.id);

        if (!current) {
          await acceptPendingInvite(currentUser.id, currentUser.email ?? null);
          current = await loadCurrentMembership(currentUser.id);
        }

        if (!current) {
          setGroup(null);
          setMembership(null);
          setTasks([]);
          setMyTasks([]);
          setMembers([]);
          setInvites([]);
          setResources([]);
          setViewState("needs-group");
          return;
        }

        setGroup(current.group);
        setMembership(current.membership);

        const [dateTasks, assignedTasks, groupMembers, groupInvites] = await Promise.all([
          loadTasksByDate(current.group.id, selectedDate),
          loadMyTasks(current.group.id, currentUser.id, selectedDate),
          loadMembers(current.group.id),
          current.membership.role === "leader" ? loadInvites(current.group.id) : Promise.resolve([]),
        ]);

        setTasks(dateTasks);
        setMyTasks(assignedTasks);
        setMembers(groupMembers);
        setInvites(groupInvites);
        setViewState("ready");

        try {
          setResources(await loadResourcesWithPreviews(current.group.id));
        } catch {
          setResources([]);
          setMessage("资源共享还没有初始化，请在 Supabase SQL Editor 重新运行 schema.sql");
        }
      } catch (error) {
        setMessage(getErrorMessage(error, "加载数据失败，请确认 Supabase 数据库脚本已经执行成功"));
      } finally {
        setIsRefreshing(false);
      }
    },
    [selectedDate],
  );

  useEffect(() => {
    if (!hasSupabaseConfig) {
      setViewState("signed-out");
      return;
    }

    supabase.auth
      .getSession()
      .then(({ data }) => {
        setSession(data.session);
        if (data.session?.user) {
          void refreshWorkspace(data.session.user);
        } else {
          setViewState("signed-out");
        }
      })
      .catch((error) => {
        setMessage(getErrorMessage(error, "连接登录服务失败"));
        setViewState("signed-out");
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        void refreshWorkspace(nextSession.user);
      } else {
        setViewState("signed-out");
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (viewState === "ready" && user) {
      void refreshWorkspace(user);
    }
  }, [selectedDate]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    setSession(null);
    setGroup(null);
    setMembership(null);
    setTasks([]);
    setMyTasks([]);
    setResources([]);
  }

  async function runAction(action: () => Promise<void>, success: string) {
    setIsSubmitting(true);
    setMessage("");
    try {
      await action();
      setMessage(success);
      await refreshWorkspace(user);
    } catch (error) {
      setMessage(getErrorMessage(error, "操作失败"));
    } finally {
      setIsSubmitting(false);
    }
  }

  const availableTasks = useMemo(() => tasks.filter((task) => !task.assignee_id), [tasks]);
  const completedCount = useMemo(() => myTasks.filter((task) => task.completed).length, [myTasks]);

  if (!hasSupabaseConfig) {
    return <MissingConfig appRef={appRef} />;
  }

  if (viewState === "loading") {
    return <ShellLoading appRef={appRef} />;
  }

  if (viewState === "signed-out") {
    return <AuthScreen appRef={appRef} initialEmail={initialInviteEmail} />;
  }

  if (viewState === "needs-group") {
    return (
      <CreateGroupScreen
        appRef={appRef}
        user={user}
        isBusy={isSubmitting}
        message={message}
        onCreate={(name) =>
          runAction(async () => {
            if (!user) return;
            await createGroup(name, user.id, user.email ?? null);
          }, "小组已创建")
        }
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <main className="app-shell" ref={appRef}>
      <header className="topbar">
        <div>
          <p className="eyebrow">小组任务分配</p>
          <h1>{group?.name ?? "我的小组"}</h1>
        </div>
        <div className="topbar-actions">
          <button className="icon-button" type="button" onClick={() => refreshWorkspace(user)} disabled={isRefreshing} title="刷新">
            <RefreshCw size={18} />
          </button>
          <button className="ghost-button" type="button" onClick={handleSignOut}>
            <LogOut size={18} />
            退出
          </button>
        </div>
      </header>

      {message && <div className="notice">{message}</div>}

      <section className="stats-grid">
        <Metric label="今日可领取" value={availableTasks.length.toString()} icon={<ClipboardList size={20} />} />
        <Metric label="我的任务" value={myTasks.length.toString()} icon={<UserRound size={20} />} />
        <Metric label="已完成" value={`${completedCount}/${myTasks.length}`} icon={<CheckCircle2 size={20} />} />
        <Metric label="成员" value={members.length.toString()} icon={<UsersRound size={20} />} />
      </section>

      <section className="workspace">
        <div className="panel task-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">任务列表</p>
              <h2>{formatDate(selectedDate)}</h2>
            </div>
            <label className="date-picker">
              <CalendarDays size={18} />
              <input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} />
            </label>
          </div>
          <TaskList
            tasks={tasks}
            userId={user?.id ?? ""}
            isBusy={isSubmitting}
            onClaim={(taskId) =>
              runAction(async () => {
                if (!user) return;
                await claimTask(taskId, user.id);
              }, "任务已领取")
            }
            onToggle={(taskId, completed) => runAction(() => toggleTaskCompleted(taskId, completed), "任务状态已更新")}
          />
        </div>

        <aside className="panel">
          <div className="panel-header compact">
            <div>
              <p className="eyebrow">我的任务</p>
              <h2>今日安排</h2>
            </div>
          </div>
          <MyTaskList tasks={myTasks} onToggle={(taskId, completed) => runAction(() => toggleTaskCompleted(taskId, completed), "任务状态已更新")} />
        </aside>
      </section>

      {isLeader && group && user && (
        <LeaderPanel
          groupId={group.id}
          userId={user.id}
          selectedDate={selectedDate}
          members={members}
          invites={invites}
          isBusy={isSubmitting}
          onMessage={setMessage}
          onCreateTask={(input) => runAction(() => createTask(input), "任务已创建")}
          onInvite={(email) => runAction(() => inviteMember(group.id, email, user.id), "邀请已发送")}
        />
      )}

      {group && user && (
        <ResourcePanel
          groupId={group.id}
          userId={user.id}
          resources={resources}
          isBusy={isSubmitting}
          onUpload={async (file) => {
            setIsSubmitting(true);
            setMessage("");
            try {
              await uploadResource({ groupId: group.id, userId: user.id, file });
              setResources(await loadResourcesWithPreviews(group.id));
              setMessage("资源已上传");
              return { ok: true, message: "资源已上传" };
            } catch (error) {
              const errorMessage = getErrorMessage(error, "资源上传失败");
              setMessage(errorMessage);
              return { ok: false, message: errorMessage };
            } finally {
              setIsSubmitting(false);
            }
          }}
          onOpen={async (filePath) => {
            try {
              const url = await getResourceUrl(filePath);
              const link = document.createElement("a");
              link.href = url;
              link.download = "";
              link.rel = "noopener noreferrer";
              document.body.appendChild(link);
              link.click();
              link.remove();
            } catch (error) {
              setMessage(getErrorMessage(error, "资源打开失败"));
            }
          }}
        />
      )}
    </main>
  );
}

function MissingConfig({ appRef }: { appRef: React.RefObject<HTMLElement> }) {
  return (
    <main className="center-screen" ref={appRef}>
      <section className="auth-card">
        <p className="eyebrow">需要配置 Supabase</p>
        <h1>补充环境变量后即可运行</h1>
        <p className="muted">请复制 `.env.example` 为 `.env.local`，填入 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`。</p>
      </section>
    </main>
  );
}

function ShellLoading({ appRef }: { appRef: React.RefObject<HTMLElement> }) {
  return (
    <main className="center-screen" ref={appRef}>
      <section className="auth-card">
        <p className="eyebrow">正在加载</p>
        <h1>连接任务空间</h1>
      </section>
    </main>
  );
}

function AuthScreen({ appRef, initialEmail }: { appRef: React.RefObject<HTMLElement>; initialEmail: string }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState(
    initialEmail ? "请使用被邀请的邮箱登录或注册，进入后会自动加入小组。" : "",
  );
  const [isBusy, setIsBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setIsBusy(true);
    setMessage("");
    try {
      const response =
        mode === "login"
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({ email, password });

      if (response.error) throw response.error;
      setMessage(mode === "login" ? "登录成功" : "注册成功，请查看邮箱确认设置");
    } catch (error) {
      setMessage(getErrorMessage(error, "认证失败"));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <main className="center-screen" ref={appRef}>
      <section className="auth-card">
        <p className="eyebrow">小组任务分配</p>
        <h1>{mode === "login" ? "登录工作台" : "创建账号"}</h1>
        <form className="form" onSubmit={submit}>
          <label>
            邮箱
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required placeholder="name@example.com" />
          </label>
          <label>
            密码
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={6} placeholder="至少 6 位" />
          </label>
          {message && <p className="form-message">{message}</p>}
          <button className="primary-button" type="submit" disabled={isBusy}>
            {mode === "login" ? "登录" : "注册"}
          </button>
        </form>
        <button className="link-button" type="button" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
          {mode === "login" ? "还没有账号？去注册" : "已有账号？去登录"}
        </button>
      </section>
    </main>
  );
}

function CreateGroupScreen({
  appRef,
  user,
  isBusy,
  message,
  onCreate,
  onSignOut,
}: {
  appRef: React.RefObject<HTMLElement>;
  user: User | null;
  isBusy: boolean;
  message: string;
  onCreate: (name: string) => void;
  onSignOut: () => void;
}) {
  const [name, setName] = useState("");

  return (
    <main className="center-screen" ref={appRef}>
      <section className="auth-card">
        <p className="eyebrow">{user?.email}</p>
        <h1>创建你的第一个小组</h1>
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            onCreate(name.trim());
          }}
        >
          <label>
            小组名称
            <input value={name} onChange={(event) => setName(event.target.value)} required placeholder="例如：课程项目 A 组" />
          </label>
          {message && <p className="form-message">{message}</p>}
          <button className="primary-button" type="submit" disabled={isBusy || !name.trim()}>
            创建小组
          </button>
        </form>
        <button className="link-button" type="button" onClick={onSignOut}>
          换一个账号
        </button>
      </section>
    </main>
  );
}

function Metric({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <article className="metric">
      <span>{icon}</span>
      <div>
        <p>{label}</p>
        <strong>{value}</strong>
      </div>
    </article>
  );
}

function TaskList({
  tasks,
  userId,
  isBusy,
  onClaim,
  onToggle,
}: {
  tasks: Task[];
  userId: string;
  isBusy: boolean;
  onClaim: (taskId: string) => void;
  onToggle: (taskId: string, completed: boolean) => void;
}) {
  if (tasks.length === 0) {
    return <EmptyState title="这一天还没有任务" text="组长创建任务后，成员就可以在这里领取。" />;
  }

  return (
    <div className="task-list">
      {tasks.map((task) => {
        const mine = task.assignee_id === userId;
        return (
          <article className={`task-row ${task.completed ? "completed" : ""}`} key={task.id}>
            <div className="task-main">
              <div className="task-title-line">
                <h3>{task.title}</h3>
                <StatusPill task={task} mine={mine} />
              </div>
              {task.description && <p>{task.description}</p>}
              <div className="task-meta">
                <span>
                  <Clock3 size={15} />
                  {formatTime(task.due_time)}
                </span>
                <span>
                  <UserRound size={15} />
                  {task.assignee_email ?? "未领取"}
                </span>
              </div>
            </div>
            <div className="task-actions">
              {!task.assignee_id && (
                <button className="secondary-button" type="button" onClick={() => onClaim(task.id)} disabled={isBusy}>
                  领取
                </button>
              )}
              {mine && (
                <label className="check-control">
                  <input type="checkbox" checked={task.completed} onChange={(event) => onToggle(task.id, event.target.checked)} />
                  完成
                </label>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function MyTaskList({ tasks, onToggle }: { tasks: Task[]; onToggle: (taskId: string, completed: boolean) => void }) {
  if (tasks.length === 0) {
    return <EmptyState title="今日还没有领取任务" text="从左侧任务列表领取任务后，会显示在这里。" />;
  }

  return (
    <div className="mini-list">
      {tasks.map((task) => (
        <label className="mini-task" key={task.id}>
          <input type="checkbox" checked={task.completed} onChange={(event) => onToggle(task.id, event.target.checked)} />
          <span>
            <strong>{task.title}</strong>
            <small>{formatTime(task.due_time)}</small>
          </span>
        </label>
      ))}
    </div>
  );
}

function StatusPill({ task, mine }: { task: Task; mine: boolean }) {
  if (task.completed) return <span className="pill done">已完成</span>;
  if (mine) return <span className="pill mine">我的任务</span>;
  if (task.assignee_id) return <span className="pill claimed">已领取</span>;
  return <span className="pill open">可领取</span>;
}

function LeaderPanel({
  groupId,
  userId,
  selectedDate,
  members,
  invites,
  isBusy,
  onMessage,
  onCreateTask,
  onInvite,
}: {
  groupId: string;
  userId: string;
  selectedDate: string;
  members: GroupMember[];
  invites: Invite[];
  isBusy: boolean;
  onMessage: (message: string) => void;
  onCreateTask: (input: { groupId: string; title: string; description: string; taskDate: string; dueTime: string; userId: string }) => void;
  onInvite: (email: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [taskDate, setTaskDate] = useState(selectedDate);
  const [dueTime, setDueTime] = useState("");
  const [email, setEmail] = useState("");

  async function copyInviteLink(inviteEmail: string) {
    const url = new URL(window.location.origin);
    url.searchParams.set(inviteEmailParam, inviteEmail);
    await navigator.clipboard.writeText(url.toString());
    onMessage("邀请链接已复制，发送给成员即可");
  }

  useEffect(() => {
    setTaskDate(selectedDate);
  }, [selectedDate]);

  return (
    <section className="leader-grid">
      <div className="panel">
        <div className="panel-header compact">
          <div>
            <p className="eyebrow">组长管理</p>
            <h2>创建任务</h2>
          </div>
          <Plus size={20} />
        </div>
        <form
          className="form inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            onCreateTask({ groupId, title: title.trim(), description: description.trim(), taskDate, dueTime, userId });
            setTitle("");
            setDescription("");
            setDueTime("");
          }}
        >
          <label>
            任务标题
            <input value={title} onChange={(event) => setTitle(event.target.value)} required placeholder="例如：整理调研资料" />
          </label>
          <label>
            描述
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} placeholder="补充要求、交付物或注意事项" />
          </label>
          <div className="form-row">
            <label>
              日期
              <input type="date" value={taskDate} onChange={(event) => setTaskDate(event.target.value)} required />
            </label>
            <label>
              截止时间
              <input type="time" value={dueTime} onChange={(event) => setDueTime(event.target.value)} />
            </label>
          </div>
          <button className="primary-button" type="submit" disabled={isBusy || !title.trim()}>
            创建任务
          </button>
        </form>
      </div>

      <div className="panel">
        <div className="panel-header compact">
          <div>
            <p className="eyebrow">成员</p>
            <h2>邀请与名单</h2>
          </div>
          <MailPlus size={20} />
        </div>
        <form
          className="invite-form"
          onSubmit={(event) => {
            event.preventDefault();
            onInvite(email);
            setEmail("");
          }}
        >
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required placeholder="成员邮箱" />
          <button className="secondary-button" type="submit" disabled={isBusy || !email.trim()}>
            邀请
          </button>
        </form>
        <div className="people-list">
          {members.map((member) => (
            <div className="person-row" key={member.id}>
              <span>{member.email ?? member.user_id}</span>
              <strong>{member.role === "leader" ? "组长" : "成员"}</strong>
            </div>
          ))}
          {invites.map((invite) => (
            <div className="person-row pending" key={invite.id}>
              <span>{invite.email}</span>
              <div className="person-actions">
                <strong>{invite.status === "accepted" ? "已加入" : "待加入"}</strong>
                {invite.status === "pending" && (
                  <button className="text-button" type="button" onClick={() => copyInviteLink(invite.email)}>
                    复制链接
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty-state">
      <ClipboardList size={28} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

function ResourcePanel({
  resources,
  isBusy,
  onUpload,
  onOpen,
}: {
  groupId: string;
  userId: string;
  resources: ResourceWithPreview[];
  isBusy: boolean;
  onUpload: (file: File) => Promise<{ ok: boolean; message: string }>;
  onOpen: (filePath: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [uploadMessage, setUploadMessage] = useState("");

  return (
    <section className="panel resource-panel">
      <div className="panel-header compact">
        <div>
          <p className="eyebrow">资源共享</p>
          <h2>小组资料库</h2>
        </div>
        <Share2 size={20} />
      </div>
      <form
        className="resource-upload"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!file) return;
          setUploadMessage("正在上传资源...");
          const result = await onUpload(file);
          setUploadMessage(result.message);
          if (result.ok) {
            setFile(null);
            event.currentTarget.reset();
          }
        }}
      >
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.psd,image/*,application/pdf"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <button className="secondary-button" type="submit" disabled={isBusy || !file}>
          上传资源
        </button>
      </form>
      {uploadMessage && <p className="resource-message">{uploadMessage}</p>}
      {resources.length === 0 ? (
        <EmptyState title="还没有共享资源" text="组长和成员上传文件后，会在这里共享给整个小组。" />
      ) : (
        <div className="resource-list">
          {resources.map((resource) => (
            <article className="resource-row" key={resource.id}>
              <div className="resource-content">
                {resource.previewUrl ? (
                  <img className="resource-preview" src={resource.previewUrl} alt={resource.name} />
                ) : (
                  <div className="resource-file-icon">{getFileLabel(resource)}</div>
                )}
                <div>
                  <h3>{resource.name}</h3>
                  <p>
                    {formatFileSize(resource.file_size)} · {resource.uploader_email ?? "小组成员"}
                  </p>
                </div>
              </div>
              <button className="secondary-button" type="button" onClick={() => onOpen(resource.file_path)}>
                下载
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function formatFileSize(size: number | null) {
  if (!size) return "未知大小";
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function isPreviewableImage(resource: Resource) {
  const fileType = resource.file_type?.toLowerCase() ?? "";
  const fileName = resource.name.toLowerCase();
  return (
    fileType.startsWith("image/") &&
    !fileType.includes("photoshop") &&
    !fileName.endsWith(".psd")
  );
}

function getFileLabel(resource: Resource) {
  const fileName = resource.name.toLowerCase();
  if (fileName.endsWith(".psd")) return "PSD";
  if (fileName.endsWith(".pdf")) return "PDF";
  return "FILE";
}
