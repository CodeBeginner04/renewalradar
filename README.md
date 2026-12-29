# RenewalRadar

Never miss a cancel-by date. Claude does the thinking; this app stores, tracks and lets people edit.
**There is no AI model, AI API or AI key in this app.**

## How it works

```
You -> Claude -> (MCP over HTTPS) -> /mcp/<token> --+
                                                     +--> service.ts --> PostgreSQL
You -> Browser -> React dashboard -> /api ----------+
```

MCP is the plug between Claude and an app: the app publishes a list of named actions ("tools") with
the inputs each needs, and Claude calls them. Claude and the dashboard go through the same business logic.

| File | What it does |
|---|---|
| `server/db.ts` | Tables and constraints (created automatically at startup) |
| `server/schemas.ts` | Input validation shared by MCP and dashboard |
| `server/service.ts` | Business logic: cancel-by date, urgency, history |
| `server/mcp.ts` | The 8 MCP tools |
| `server/api.ts`, `auth.ts` | Dashboard API and login |
| `server/export.ts` | CSV and calendar feed |
| `web/src/` | React + Tailwind dashboard |
| `tests/e2e.test.ts` | Real MCP client against a running server |

**Data model:** a workspace has many vendors; a vendor has many contracts; a contract has many history events.
`cancel_by` is computed by the database as `renewal_date - notice_period_days`.

## Run locally (Node 22+)

```bash
npm ci
cp .env.example .env      # fill in DATABASE_URL, SESSION_SECRET, DEMO_PASSWORD
npm run build
npm start                 # http://localhost:3000
npm test                  # in a second terminal, with the server running
```

No local PostgreSQL? Use your Supabase connection string in `.env`.

## Deploy

1. **Supabase:** create a project (pick a region near India). Click **Connect** and copy the **Session pooler**
   connection string. Put your database password into it.
2. **GitHub:** create an empty repository called `renewalradar`, then in this folder:
   ```bash
   git init -b main
   git add .
   git status            # .env must NOT be listed
   git commit -m "RenewalRadar MVP"
   git remote add origin https://github.com/<your-username>/renewalradar.git
   git push -u origin main
   ```
3. **Render:** New > Blueprint > choose the repository. Enter `DATABASE_URL` and a `DEMO_PASSWORD`
   (12+ characters). Deploy. Pick a Singapore region if offered, to keep it close to the database.
4. Open `https://<your-app>.onrender.com/health`. It should show `{"ok":true}`.
5. Test the live deployment: `BASE_URL=https://<your-app>.onrender.com npm test`
   (this creates two throwaway workspaces; your demo account is not touched).

## Connect to Claude

1. Sign in to the live app and open **Connect Claude**. Copy the MCP server URL.
2. In Claude: **Customize > Connectors**, add a custom connector, paste the URL. No OAuth details needed.
3. In a new chat, make sure the connector is on, and try:
   - "Create a contract for AWS. The annual value is INR 240000. It renews on 31 March 2027. Notice period 30 days. Assign it to the finance team."
   - "Which contracts need a decision in the next 90 days?"
   - "Change the AWS contract status to under review."

The free Claude plan allows one custom connector.

## Common errors

| Symptom | Fix |
|---|---|
| `ENETUNREACH` or timeout connecting to Supabase from Render | Use the Session pooler string, not the direct one |
| `password authentication failed` | Re-type the password; URL-encode characters like `@` or `#` |
| `SESSION_SECRET must be at least 32 characters` | Set it in Render > Environment |
| Login works locally but not with `NODE_ENV=production` on http | Production cookies need HTTPS. Leave `NODE_ENV` unset locally |
| Claude cannot connect | The URL must be public HTTPS and include the full token. Check `/health` first |
| Claude shows old tools | Remove the connector and add it again |

## Final checklist on the live app

- [ ] `npm test` passes against the live URL
- [ ] `/health` opens in a private browser window
- [ ] Claude lists 8 tools
- [ ] The three prompts above work and appear in the dashboard
- [ ] An edit in the dashboard is returned correctly when you ask Claude again
- [ ] Data is still there after a Render restart
- [ ] Demo login works in a private window
- [ ] Calendar feed URL downloads an `.ics` file

## Security: what this demo does and does not do

Does: scrypt password hashing, signed HttpOnly cookies, per-workspace isolation, input validation,
parameterised queries, row level security on tables, rate-limited sign-in, archive instead of delete.

Does not (yet): OAuth for MCP (the secret URL is the key, so treat it like a password), team accounts and
roles, password reset, database TLS certificate verification unless `DATABASE_CA` is set, email reminders.
Do not put real confidential contracts in the shared demo account.
