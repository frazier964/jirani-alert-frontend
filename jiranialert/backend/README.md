# Jirani Alert Firebase Backend

Firebase backend scaffold for Jirani Alert.

## Setup

1. Create a Firebase project in the Firebase console.
2. Confirm `.firebaserc` points to the Firebase project ID `jiranialert`.
3. Install dependencies:

```bash
npm install
npm --prefix functions install
```

4. Log in and select the project:

```bash
npx firebase login
npx firebase use your-firebase-project-id
```

5. Run locally:

```bash
npm run emulators
```

For local frontend development, start the backend emulator first, then run the frontend dev server so `/api` requests can reach the emulator on `127.0.0.1:5005`.

On this Windows machine, you can also use the helper script that adds the installed Java runtime to PATH before starting Firebase:

```powershell
.\start-emulators.ps1
```

### Local admin account

The local Auth emulator does not automatically contain production users. After starting the Auth and Firestore emulators, create a local-only admin account with:

```powershell
cd functions
npm run bootstrap:local-admin
```

The command prompts for an email, hidden password, and estate ID, then creates the Auth user and admin profile only in the emulators at `127.0.0.1:9099` and `127.0.0.1:9001`. It does not import production accounts or create responder records. To display actual responders locally, import their real Firestore data into the Firestore emulator.

### Superadmin account

The superadmin is a single trusted account per Firebase project. From `backend/functions`, run:

```powershell
npm run bootstrap:superadmin
```

Choose `emulator` to bootstrap the local Auth and Firestore emulators, or `production` to use Application Default Credentials for the `jiranialert` project. Production requires an explicit confirmation; both modes ask you to confirm email ownership. For a new account, enter a strong replacement password twice in the hidden terminal prompt. Existing Auth users must explicitly confirm promotion; their password is not changed by this script. Deploy the reviewed Functions and frontend changes before creating the production account so role resolution and the dashboard route are available. Run it separately for the emulator and production because their user stores are independent.

Never put passwords in source, shell arguments, deployment configuration, or chat. Do not deploy credentials. The frontend/backend changes do not provision accounts or modify production data; deploy Functions only after reviewing and testing them.

6. Deploy:

```bash
npm run deploy
```

### Firestore indexes
If you add or update composite indexes, deploy them with:

```bash
npx firebase deploy --only firestore:indexes
```

Or deploy both functions and indexes together:

```bash
npx firebase deploy --only functions,firestore:indexes
```

## Functions

- `health`: checks that the backend is running.
- `createUserProfile`: creates resident/responder profiles and records Local Admin requests without granting admin privileges.
- `createEmergencyReport`: creates a report, alert, and reporter notification.
- `activateEmergency`: creates an idempotent public emergency alert and notifies responders.
- `listEmergencyReports`: returns reports for a user, or all reports for responders/admins.
- `listNotifications`: returns notifications for a user.
- `markNotificationRead`: marks a notification as read.
- `submitSupportRequest`: validates and rate-limits guest support submissions, stores the request, and attempts requester/admin email notifications.
- `getLocalAdminDashboard`: includes support requests for authenticated, estate-assigned administrators.
- `getSuperAdminDashboard`: returns the global profile directory, estate summaries, and pending Local Admin requests to the singleton superadmin.
- `reviewSuperAdminApplication`: allows only the singleton superadmin to approve or reject verified Local Admin requests.
- `manageLocalUser`: manages estate-scoped accounts; only the superadmin can manage administrator accounts.

Public signup can request Local Admin access, but the account remains a resident until the superadmin approves it. Superadmin access is checked against both the account role and the server-only `systemConfig/superadmin` singleton. The `bootstrap:local-admin` script remains emulator-only and does not create superadmins.

Guest requests are stored in the private `supportRequests` collection. Client Firestore access to requests and rate-limit records is denied; administrators read requests through the authenticated dashboard function. The requester receipt and admin notification use the existing SMTP settings. Admin recipients come from `SUPER_ADMIN_EMAILS` and registered profiles with `role: "admin"` and an email address. A receipt confirms submission but does not verify ownership of the supplied email address.

## Frontend proxy

The frontend uses the same `/api` base in local development and on Vercel. In development, Vite proxies `/api` to the Functions emulator at `http://127.0.0.1:5005/jiranialert/us-central1`. In production, Vercel serves `/api/getUserProfile` and `/api/listSystemAnnouncements` directly using Firebase Admin; these two routes do not require Firebase Cloud Functions. Other API routes that use the Functions proxy still require their corresponding Cloud Functions to be deployed.

For these Vercel routes, configure `FIREBASE_SERVICE_ACCOUNT` as a Vercel server-side environment variable containing the Firebase service-account JSON, or configure `FIREBASE_ADMIN_CLIENT_EMAIL`, `FIREBASE_ADMIN_PRIVATE_KEY`, and `FIREBASE_PROJECT_ID`. Do not use a `VITE_` prefix for credentials. Redeploy after adding or changing environment variables. Firebase Admin accesses Firebase Auth and Firestore from the Vercel functions, so the Firebase project still needs to have those services enabled; deploying Cloud Functions is not required for profile lookup or announcements.

Requests should include a Firebase Auth ID token:

```http
Authorization: Bearer <firebase-id-token>
```

After changing functions, deploy them from this directory with `npm run deploy:functions`.
The Firebase project must be on the Blaze (pay-as-you-go) plan because Cloud Functions deployment requires Cloud Build and Artifact Registry. Verify the deployment with:

```bash
curl https://us-central1-jiranialert.cloudfunctions.net/health
```

The response should be JSON with `"ok": true`, not the Firebase `404 Page not found` HTML page.

## Verification email delivery

The signup and resend verification flows use the backend SMTP configuration in `functions/.env`. To send branded verification emails instead of Firebase's default mail, configure either Gmail App Password settings or another SMTP provider and restart the backend emulator.
