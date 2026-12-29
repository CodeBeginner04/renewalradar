# RenewalRadar

**Never miss a contract renewal or cancellation deadline.**

RenewalRadar is a contract renewal management platform that helps teams track vendors, manage contracts, monitor renewal dates, and avoid unwanted automatic renewals.

Claude acts as the AI interface through the Model Context Protocol (MCP), while RenewalRadar handles data storage, business logic, tracking, and editing.

**Important:** RenewalRadar does not contain its own AI model or make AI API calls. Claude connects externally through MCP.

## 1. How It Works

```text
                 Claude
                    |
               MCP over HTTPS
                    |
              /mcp/<token>
                    |
                    v
Browser ------> Service Layer
                    |
              PostgreSQL
                    |
              RenewalRadar
               Dashboard
```

Both Claude and the React dashboard use the same backend business logic.

MCP exposes named tools that Claude can invoke to interact with contracts and vendors.

## 2. Key Features

- Contract and vendor management.
- Automatic cancellation deadline calculation.
- Renewal date and notice-period tracking.
- Contract urgency monitoring.
- Contract status updates and editing.
- Historical event tracking.
- CSV data export.
- Calendar feed export.
- Claude integration through MCP.
- Workspace-level data isolation.

## 3. Project Architecture

| File / Directory | Responsibility |
|---|---|
| `server/db.ts` | Database tables and constraints |
| `server/schemas.ts` | Shared input validation |
| `server/service.ts` | Core business logic |
| `server/mcp.ts` | Eight MCP tools |
| `server/api.ts` | Dashboard API |
| `server/auth.ts` | Authentication |
| `server/export.ts` | CSV and calendar exports |
| `web/src/` | React + Tailwind frontend |
| `tests/e2e.test.ts` | End-to-end MCP tests |

### Data Model

- A workspace contains multiple vendors.
- A vendor can have multiple contracts.
- A contract can have multiple historical events.

The cancellation deadline is calculated automatically:

`cancel_by = renewal_date - notice_period_days`

## 4. Technology Stack

- **Frontend:** React, Tailwind CSS
- **Backend:** Node.js, TypeScript
- **Database:** PostgreSQL
- **AI Integration:** Model Context Protocol (MCP), Claude
- **Deployment:** Render
- **Database Hosting:** Supabase

## 5. Run Locally

**Prerequisites:**
- Node.js 22 or later
- npm
- PostgreSQL or a Supabase database

Clone the repository:

```bash
git clone https://github.com/CodeBeginner04/renewalradar.git
cd renewalradar
```

Install dependencies:

```bash
npm ci
```

Create your environment file:

```bash
cp .env.example .env
```

Configure the following environment variables in `.env`:

```env
DATABASE_URL=your_database_connection_string
SESSION_SECRET=your_32_character_or_longer_secret
DEMO_PASSWORD=your_secure_demo_password
```

Build and start the application:

```bash
npm run build
npm start
```

Open:

`http://localhost:3000`

Run tests in a separate terminal while the server is running:

```bash
npm test
```

## 6. Deployment

### Step 1: Database Setup

1. Create a project on Supabase.
2. Open the Connect section.
3. Copy the Session Pooler connection string.
4. Configure your database credentials securely.

### Step 2: Deploy on Render

1. Connect your GitHub account to Render.
2. Select New → Blueprint.
3. Choose the RenewalRadar repository.
4. Configure the required environment variables:
   - `DATABASE_URL`
   - `SESSION_SECRET`
   - `DEMO_PASSWORD`
5. Deploy the application.

### Step 3: Verify Deployment

Open:

`https://<your-app>.onrender.com/health`

Expected response:

```json
{
  "ok": true
}
```

Run the end-to-end tests against the deployed application:

```bash
BASE_URL=https://<your-app>.onrender.com npm test
```

## 7. Connect Claude Through MCP

1. Sign in to the deployed RenewalRadar application.
2. Open the **Connect Claude** section.
3. Copy the generated MCP server URL.
4. Open Claude.
5. Navigate to Customize → Connectors.
6. Add a custom connector and provide the MCP URL.
7. Enable the connector in a new conversation.

### Example Prompts

**Create a contract**

"Create a contract for AWS. The annual value is INR 240000. It renews on 31 March 2027. Notice period 30 days. Assign it to the finance team."

**Track upcoming renewals**

"Which contracts need a decision in the next 90 days?"

**Update contract status**

"Change the AWS contract status to under review."

Claude can use the available MCP tools to perform these operations.

## 8. Common Issues

| Issue | Possible Solution |
|---|---|
| Supabase connection timeout | Use the Session Pooler connection string |
| Password authentication failed | Verify credentials and URL-encode special characters |
| Invalid SESSION_SECRET | Use a secret containing at least 32 characters |
| Login issues in production | Ensure HTTPS is configured |
| Claude cannot connect | Verify the public HTTPS MCP URL and authentication token |
| Claude displays outdated tools | Remove and reconnect the custom connector |

## 9. Deployment Checklist

- [ ] Application builds successfully.
- [ ] Database connection works.
- [ ] Health endpoint returns `{"ok":true}`.
- [ ] Login works in a private browser window.
- [ ] Claude successfully discovers all eight MCP tools.
- [ ] Contract creation works through Claude.
- [ ] Contract updates appear in the dashboard.
- [ ] CSV export works.
- [ ] Calendar feed downloads successfully.
- [ ] Data persists after application restarts.
- [ ] End-to-end tests pass against the deployed application.

## 10. Security Considerations

### Implemented

- Scrypt-based password hashing.
- Signed HttpOnly session cookies.
- Workspace-level data isolation.
- Input validation.
- Parameterized database queries.
- Row-level security on database tables.
- Rate-limited authentication.
- Archive instead of permanent deletion.

### Current Limitations

- MCP authentication uses a secret URL rather than OAuth.
- Team accounts and role-based access are not yet implemented.
- Password reset functionality is not available.
- Database TLS certificate verification requires additional configuration.
- Email reminders are not currently supported.

**Security Note:** Treat MCP connection URLs as passwords. Never expose database credentials, session secrets, or confidential contract information in public repositories.