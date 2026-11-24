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
- `createEmergencyReport`: creates a report, alert, and reporter notification.
- `activateEmergency`: creates an idempotent public emergency alert and notifies responders.
- `listEmergencyReports`: returns reports for a user, or all reports for responders/admins.
- `listNotifications`: returns notifications for a user.
- `markNotificationRead`: marks a notification as read.
- `submitSupportRequest`: validates and rate-limits guest support submissions, stores the request, and attempts requester/admin email notifications.
- `getLocalAdminDashboard`: includes support requests for authenticated, estate-assigned administrators.

Guest requests are stored in the private `supportRequests` collection. Client Firestore access to requests and rate-limit records is denied; administrators read requests through the authenticated dashboard function. The requester receipt and admin notification use the existing SMTP settings. Admin recipients come from `SUPER_ADMIN_EMAILS` and registered profiles with `role: "admin"` and an email address. A receipt confirms submission but does not verify ownership of the supplied email address.

## Frontend proxy

The frontend uses the same `/api` base in local development and on Vercel. In development, Vite proxies `/api` to the Functions emulator at `http://127.0.0.1:5005/jiranialert/us-central1`. In production, Vercel rewrites `/api/*` to the deployed Cloud Functions backend.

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
