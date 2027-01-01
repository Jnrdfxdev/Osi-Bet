# Osi-Bet
Starter backend. Node 20+.

    npm install
    npm test
    npm start

## Check your data plan
    SPORTMONKS_API_TOKEN=xxx npm run check:data

## Permanent pick history (Firestore)
1. Firebase console > project osi-bet > create a Firestore database.
2. Project settings > Service accounts > Generate new private key.
3. On your host, set FIREBASE_SERVICE_ACCOUNT to the whole JSON file. Never commit it.

## Build the APK
1. Host this server on HTTPS.
2. Push to GitHub. Add the repository variable API_BASE_URL (no trailing slash).
3. Actions > Build APK > Run workflow, then download osi-bet-apk.
