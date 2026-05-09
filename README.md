# 小组任务分配网页

一个面向小组协作的线上任务分配网页。组长可以创建小组、邀请成员、按日期创建任务；成员可以领取当天任务，并标记完成状态。

## 功能

- 邮箱密码注册和登录
- 创建一个小组工作台
- 组长邀请成员加入小组
- 组长创建带日期、描述、截止时间的任务
- 成员按日期查看任务并自选领取
- 任务只能被一个成员领取
- 成员可以切换自己任务的完成/未完成状态
- 适配桌面和手机屏幕

## 本地运行

1. 安装依赖：

```bash
npm install
```

2. 复制环境变量文件：

```bash
cp .env.example .env.local
```

3. 在 `.env.local` 中填写 Supabase 项目的配置：

```bash
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

4. 在 Supabase SQL Editor 中执行 `supabase/schema.sql`。

5. 启动开发服务器：

```bash
npm run dev
```

## Supabase 设置

在 Supabase 控制台创建项目后：

1. 打开 SQL Editor。
2. 粘贴并执行 `supabase/schema.sql`。
3. 打开 Authentication 设置，确认 Email 登录已启用。
4. 如果不想要求邮箱确认，可以在 Authentication 设置中关闭 Confirm email。

数据库脚本包含：

- `groups`
- `group_members`
- `member_invites`
- `tasks`
- `tasks_with_assignee`
- 行级权限规则
- 领取任务和更新完成状态的安全函数

## 部署到 Vercel

1. 将项目推送到 GitHub。
2. 在 Vercel 导入仓库。
3. 添加环境变量：
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. 使用默认构建命令：

```bash
npm run build
```

5. 使用默认输出目录：

```bash
dist
```

## 第一版约束

- 默认一个用户加入一个主要小组。
- 任务按日期筛选，不包含周期重复。
- 不包含标签、评论、附件和复杂优先级。
