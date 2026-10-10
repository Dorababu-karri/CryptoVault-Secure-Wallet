# CryptoVault Commands Guide

This file contains a historical log of all the major terminal commands we have run to build CryptoVault from scratch, along with simple explanations of what they do.

## 1. Project Reset
```bash
Remove-Item -Path "d:\Major Project\*" -Recurse -Force
```
* **Explanation:** We used this command initially to completely wipe out the old, messy code in the folder (while keeping the `.git` history) so we could start with a completely blank canvas.

## 2. Frontend (Website) Setup
```bash
npx -y create-vite@latest ./ --template react-ts --no-interactive --overwrite
```
* **Explanation:** This instantly built the foundation for our website. It set up React and TypeScript in the main folder so we didn't have to create all the starter files manually.

```bash
npm install
```
* **Explanation:** This downloaded all the required third-party code packages that React and Vite need to work properly.

```bash
npm install -D @tailwindcss/vite tailwindcss
```
* **Explanation:** This downloaded Tailwind CSS, which is the tool we use to easily add colors, spacing, and beautiful styling to our website.

```bash
npm run build
```
* **Explanation:** This command packages up the entire website into a compressed, production-ready format. We run this to verify that our code doesn't have any hidden errors.

## 3. Backend (API Server) Setup
```bash
mkdir server
cd server
npm init -y
```
* **Explanation:** We created a brand new folder called `server` specifically for our backend brain, and initialized it as a new Node.js project.

```bash
npm install express pg dotenv
```
* **Explanation:** We installed three crucial tools for the backend:
  * **express**: Helps us create web links (API endpoints) that the frontend can talk to.
  * **pg**: The driver that lets our backend securely talk to our PostgreSQL database.
  * **dotenv**: Lets us securely load secret passwords from the `.env` file.

```bash
npm install -D typescript @types/node @types/express @types/pg tsx
```
* **Explanation:** These are developer tools. They allow us to write our backend code using TypeScript (which catches bugs early) and execute it easily using `tsx`.

```bash
npm run dev
```
* **Explanation:** This starts up the backend server so it continuously listens for incoming requests on `http://localhost:3000`.

## 4. Database Migrations
```bash
mkdir server\migrations
mkdir server\scripts
```
* **Explanation:** We created these folders to hold our SQL scripts. This ensures that every change we make to the database is tracked and repeatable.

```bash
npm run migrate
```
* **Explanation:** This custom command runs a script we wrote (`migrate.ts`). It logs into the cloud database and executes our SQL files to automatically create tables (like the `users` table).

```bash
npx tsx scripts/verifyDb.ts
```
* **Explanation:** A quick script we ran to look inside the cloud database and confirm that our `users` table was actually created with the correct columns.
