# CryptoVault Architecture & Flow Guide

This document tracks the current architecture, data flow, and key learning points for the CryptoVault project. It will be updated as the project evolves.

## 🏗️ Current Architecture (Three-Tier)

CryptoVault is currently structured as a modern decoupled web application.

1. **Frontend (Client Tier):** 
   * **Tech:** React 19, TypeScript, Vite, Tailwind CSS v4, Ethers.js v6
   * **Role:** Handles the User Interface (UI) and **all cryptographic wallet generation**. Runs entirely in the user's browser to ensure non-custodial security.
   * **Location:** Root directory (`/src`)

2. **Backend (Application Tier):**
   * **Tech:** Node.js, Express, TypeScript
   * **Role:** The API server. It listens for requests from the frontend, processes business logic, and talks to the database.
   * **Location:** `/server` directory

3. **Database (Data Tier):**
   * **Tech:** PostgreSQL (hosted on Neon Cloud)
   * **Role:** Persistent storage for the application.
   * **Location:** Cloud (Accessed via `server/src/db.ts` using the `pg` driver)
   * **Migrations:** Custom lightweight SQL script (`server/scripts/migrate.ts`)

---

## 🗄️ Database Schema

### `users` Table
* **Purpose:** Uniquely identifies users on the platform.
* **Security:** *Non-custodial by design*. This table strictly does NOT store private keys, mnemonics, passwords, or encrypted wallet secrets.
* **Structure:**
  * `id` (UUID): Primary key.
  * `created_at` (TIMESTAMP WITH TIME ZONE): Automatically tracks when the user record was created.
  * `updated_at` (TIMESTAMP WITH TIME ZONE): Tracks the last modification.

---

## 🔄 Request & Response Flow

Here is how data currently moves through the system (using the `/health/db` endpoint as an example):

```mermaid
sequenceDiagram
    participant User as Browser (Frontend/User)
    participant Express as Backend (Express)
    participant DB as PostgreSQL (Neon Cloud)

    User->>Express: 1. HTTP GET /health/db
    activate Express
    Note over Express: Express receives the request<br/>and triggers the route handler.
    
    Express->>DB: 2. Request DB Connection (pg.Pool)
    activate DB
    Note over DB: Authenticates via .env credentials<br/>(using SSL encryption)
    
    DB-->>Express: 3. Return 'SELECT NOW()' timestamp
    deactivate DB
    
    Note over Express: Backend formats the data into JSON.
    Express-->>User: 4. HTTP 200 OK {"status":"ok", "database":"connected"}
    deactivate Express
```

---

## 💡 Important Concepts to Remember

> [!IMPORTANT]
> **Separation of Concerns:** The Frontend and Backend are completely separate. The frontend only cares about *displaying* data, and the backend only cares about *fetching/processing* data. They communicate strictly via HTTP JSON requests.

> [!TIP]
> **Environment Variables (`.env`):** NEVER hardcode secrets (like database passwords) directly into your TypeScript files. Always use `.env` files. The backend reads these at runtime using `process.env`. 

> [!WARNING]
> **SSL Requirement for Cloud DBs:** Because our database is on the internet (Neon), the connection pool in `server/src/db.ts` MUST include `ssl: { rejectUnauthorized: false }`. Without this, the connection will be blocked for security reasons.

---

## 🚀 Current Suggestions & Next Steps

Based on the current state of the project, here are my suggestions for what we should build next:

1. **Database Schema Design:** Before we write more backend code, we should decide what tables we need (e.g., `Users`, `Wallets`, `Orders`).
2. **Setup Database Migrations:** We should introduce a tool (like `node-pg-migrate` or Prisma) strictly for creating our tables in a version-controlled way.
3. **Frontend API Client:** We should set up a clean way for our React frontend to make HTTP requests to our backend (using `fetch` or `axios`).
