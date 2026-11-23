#!/usr/bin/env bash
# Puts Boost on Google Cloud the first time, and updates it every time after that.
#
#   bash deploy/google-cloud.sh                 set up anything missing, build, and deploy
#   bash deploy/google-cloud.sh secret NAME     change one key or password (for example GEMINI_API_KEY)
#
# Run it from the Boost folder in Google Cloud Shell (it has everything this needs).
# deploy/README.md explains each step.

set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
note() { printf '    %s\n' "$*"; }
stop() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

[ -f deploy/settings.env ] || stop "First copy deploy/settings.example.env to deploy/settings.env and fill it in."
# shellcheck disable=SC1091
set -a; . deploy/settings.env; set +a

[ -n "${PROJECT_ID:-}" ] || stop "Set PROJECT_ID in deploy/settings.env."
REGION=${REGION:-northamerica-northeast2}
FIRESTORE_LOCATION=${FIRESTORE_LOCATION:-$REGION}
SCHEDULER_REGION=${SCHEDULER_REGION:-northamerica-northeast1}
SERVICE=${SERVICE:-boost}
WORKER_JOB=${WORKER_JOB:-boost-worker}
BUCKET=${BUCKET:-$PROJECT_ID-boost-files}
SPEECH_MODEL=${SPEECH_MODEL:-medium}
AI_SERVICE=${AI_SERVICE:-gemini}
GEMINI_MODEL=${GEMINI_MODEL:-gemini-3.5-flash-lite}
MAX_UPLOAD_MB=${MAX_UPLOAD_MB:-500}
SA_NAME=boost-server
SA="$SA_NAME@$PROJECT_ID.iam.gserviceaccount.com"
REPO="$REGION-docker.pkg.dev/$PROJECT_ID/boost"

gcloud config set project "$PROJECT_ID" >/dev/null 2>&1 || stop "Can't open project $PROJECT_ID. Check PROJECT_ID, and that you are signed in (gcloud auth login)."

# ---------- keys and passwords (Secret Manager) ----------
secret_name() { echo "boost-$(echo "$1" | tr '[:upper:]_' '[:lower:]-')"; }
has_secret() { gcloud secrets describe "$(secret_name "$1")" >/dev/null 2>&1; }
put_secret() {
  local name; name=$(secret_name "$1")
  if gcloud secrets describe "$name" >/dev/null 2>&1; then
    printf '%s' "$2" | gcloud secrets versions add "$name" --data-file=- >/dev/null
  else
    printf '%s' "$2" | gcloud secrets create "$name" --data-file=- --replication-policy=automatic >/dev/null
  fi
}
ask_secret() {  # ask_secret NAME "question"
  local value
  read -rsp "    $2: " value; echo
  [ -n "$value" ] && put_secret "$1" "$value"
  return 0
}

if [ "${1:-}" = "secret" ]; then
  [ -n "${2:-}" ] || stop "Say which one, for example:  bash deploy/google-cloud.sh secret GEMINI_API_KEY"
  [ "$2" != "DATA_KEY" ] || stop "DATA_KEY can't be changed: private notes saved with it could no longer be read."
  ask_secret "$2" "New value for $2"
  say "Saved. Run  bash deploy/google-cloud.sh  again to use it."
  exit 0
fi

# ---------- 1. Google Cloud services ----------
say "Turning on the Google Cloud services Boost uses (the first time takes a few minutes)"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com secretmanager.googleapis.com cloudscheduler.googleapis.com \
  iamcredentials.googleapis.com storage.googleapis.com identitytoolkit.googleapis.com \
  firebaserules.googleapis.com calendar-json.googleapis.com >/dev/null

PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

# ---------- 2. Database ----------
if ! gcloud firestore databases describe --database='(default)' >/dev/null 2>&1; then
  say "Making the Firestore database in $FIRESTORE_LOCATION"
  gcloud firestore databases create --database='(default)' --location="$FIRESTORE_LOCATION" --type=firestore-native >/dev/null
fi

# Security rules: only the Boost server writes to the database; a signed-in browser could at most read
# that person's own records. The rules are in firebase/firestore.rules.
deploy_rules() {
  local api="https://firebaserules.googleapis.com/v1" token body ruleset release
  token=$(gcloud auth print-access-token) || return 1
  local auth=(-H "Authorization: Bearer $token" -H "X-Goog-User-Project: $PROJECT_ID" -H "Content-Type: application/json")
  body=$(python3 -c 'import json; print(json.dumps({"source": {"files": [{"name": "firestore.rules", "content": open("firebase/firestore.rules").read()}]}}))') || return 1
  ruleset=$(curl -fsS -X POST "$api/projects/$PROJECT_ID/rulesets" "${auth[@]}" -d "$body" \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["name"])') || return 1
  release="projects/$PROJECT_ID/releases/cloud.firestore"
  if curl -fsS -o /dev/null "$api/$release" "${auth[@]}"; then
    curl -fsS -o /dev/null -X PATCH "$api/$release" "${auth[@]}" \
      -d "{\"release\": {\"name\": \"$release\", \"rulesetName\": \"$ruleset\"}}" || return 1
  else
    curl -fsS -o /dev/null -X POST "$api/projects/$PROJECT_ID/releases" "${auth[@]}" \
      -d "{\"name\": \"$release\", \"rulesetName\": \"$ruleset\"}" || return 1
  fi
}
say "Locking the database so only the Boost server can change it"
if ! deploy_rules; then
  note "Couldn't set the database rules. Set them by hand: Firebase console > Firestore Database > Rules,"
  note "paste everything from firebase/firestore.rules, then press Publish."
fi

# ---------- 3. The server's own Google account and what it may use ----------
if ! gcloud iam service-accounts describe "$SA" >/dev/null 2>&1; then
  say "Making the account the Boost server runs as"
  gcloud iam service-accounts create "$SA_NAME" --display-name="Boost server" >/dev/null
  sleep 10  # a new account takes a moment to be known everywhere
fi
say "Giving the server account what it needs"
for role in roles/datastore.user roles/secretmanager.secretAccessor roles/firebaseauth.admin roles/logging.logWriter; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="$role" --condition=None >/dev/null
done
# Signing upload links for Cloud Storage, and starting the worker as itself.
for role in roles/iam.serviceAccountTokenCreator roles/iam.serviceAccountUser; do
  gcloud iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$SA" --role="$role" >/dev/null
done
# Cloud Build builds the image with the project's default account.
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role=roles/cloudbuild.builds.builder --condition=None >/dev/null 2>&1 || true

# ---------- 4. Storage for recordings and files ----------
if ! gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1; then
  say "Making the storage bucket gs://$BUCKET"
  gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access \
    --public-access-prevention >/dev/null
fi
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" \
  --role=roles/storage.objectAdmin >/dev/null

# ---------- 5. Keys and passwords ----------
say "Checking keys and passwords"
if ! has_secret DATA_KEY; then
  put_secret DATA_KEY "$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())')"
  note "Made a new key for private notes (kept in Secret Manager as boost-data-key)."
fi
has_secret JOBS_KEY || put_secret JOBS_KEY "$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
if [ "$AI_SERVICE" = "gemini" ] && ! has_secret GEMINI_API_KEY; then
  note "Paste your Gemini API key (from aistudio.google.com). Leave empty to skip for now."
  ask_secret GEMINI_API_KEY "Gemini API key"
fi
if [ -n "${GOOGLE_CLIENT_ID:-}" ] && ! has_secret GOOGLE_CLIENT_SECRET; then
  ask_secret GOOGLE_CLIENT_SECRET "Google OAuth client secret (for Google Calendar)"
fi
if [ -n "${MICROSOFT_CLIENT_ID:-}" ] && ! has_secret MICROSOFT_CLIENT_SECRET; then
  ask_secret MICROSOFT_CLIENT_SECRET "Microsoft client secret (for Outlook)"
fi
if [ -n "${SMTP_HOST:-}" ] && ! has_secret SMTP_PASSWORD; then
  ask_secret SMTP_PASSWORD "Email (SMTP) password"
fi
if ! has_secret MENTOR_CODES; then
  note "Mentor codes from Sapphire, separated by commas. A mentor types one to use Boost as a mentor. Leave empty to skip for now."
  ask_secret MENTOR_CODES "Mentor codes"
fi

SECRETS=""
for name in DATA_KEY JOBS_KEY GEMINI_API_KEY GOOGLE_CLIENT_SECRET MICROSOFT_CLIENT_SECRET SMTP_PASSWORD MENTOR_CODES; do
  if has_secret "$name"; then SECRETS="$SECRETS,$name=$(secret_name "$name"):latest"; fi
done
SECRETS=${SECRETS#,}
if [ "$AI_SERVICE" = "gemini" ] && ! has_secret GEMINI_API_KEY; then
  note "No Gemini key yet, so Boost uses its simpler built-in rules for now."
  AI_SERVICE=rules
fi

# ---------- 6. Build the container image ----------
if ! gcloud artifacts repositories describe boost --location="$REGION" >/dev/null 2>&1; then
  say "Making a place to keep the built server"
  gcloud artifacts repositories create boost --repository-format=docker --location="$REGION" >/dev/null
fi
TAG=$(date +%Y%m%d-%H%M%S)
IMAGE="$REPO/boost:$TAG"
say "Building Boost (about 15 to 20 minutes; the Whisper model is built in)"
gcloud builds submit --config deploy/cloudbuild.yaml \
  --substitutions="_IMAGE=$IMAGE,_SPEECH_MODEL=$SPEECH_MODEL" .

# ---------- 7. Settings for the server ----------
ENV_FILE=$(mktemp)
trap 'rm -f "$ENV_FILE"' EXIT
write_env() {
  : > "$ENV_FILE"
  add() { [ -n "$2" ] && printf '%s: "%s"\n' "$1" "${2//\"/\\\"}" >> "$ENV_FILE"; return 0; }
  add APP_ENV production
  add USE_EMULATORS false
  add STORE firestore
  add FIREBASE_PROJECT_ID "$PROJECT_ID"
  add GOOGLE_CLOUD_PROJECT "$PROJECT_ID"
  add FIREBASE_WEB_API_KEY "${FIREBASE_WEB_API_KEY:-}"
  add FIREBASE_AUTH_DOMAIN "${FIREBASE_AUTH_DOMAIN:-$PROJECT_ID.firebaseapp.com}"
  add FIREBASE_WEB_APP_ID "${FIREBASE_WEB_APP_ID:-}"
  add STORAGE_BUCKET "$BUCKET"
  add MAX_UPLOAD_MB "$MAX_UPLOAD_MB"
  add MEETING_RUNNER cloud-run-job
  add WORKER_JOB "$WORKER_JOB"
  add WORKER_REGION "$REGION"
  add JOBS_IN_PROCESS false
  add SPEECH_ENGINE whisper
  add SPEECH_MODEL "$SPEECH_MODEL"
  add AI_SERVICE "$AI_SERVICE"
  add GEMINI_MODEL "$GEMINI_MODEL"
  add APP_URL "${1:-}"
  add CORS_ORIGINS "${1:-}"
  add GOOGLE_CLIENT_ID "${GOOGLE_CLIENT_ID:-}"
  add MICROSOFT_CLIENT_ID "${MICROSOFT_CLIENT_ID:-}"
  add SMTP_HOST "${SMTP_HOST:-}"
  [ -n "${SMTP_HOST:-}" ] && add SMTP_PORT "${SMTP_PORT:-}"
  add SMTP_USER "${SMTP_USER:-}"
  add MAIL_FROM "${MAIL_FROM:-}"
  add SUPPORT_EMAIL "${SUPPORT_EMAIL:-}"
  add IDLE_SIGN_OUT_MINUTES "${IDLE_SIGN_OUT_MINUTES:-25}"
}

deploy_service() {
  gcloud run deploy "$SERVICE" --image="$IMAGE" --region="$REGION" --service-account="$SA" \
    --allow-unauthenticated --execution-environment=gen2 --cpu=2 --memory=4Gi --cpu-boost \
    --concurrency=20 --min-instances=0 --max-instances=3 --timeout=900 \
    --env-vars-file="$ENV_FILE" ${SECRETS:+--set-secrets="$SECRETS"} --quiet >/dev/null
}

# ---------- 8. The website and API ----------
say "Starting the Boost service"
if [ -z "${APP_URL:-}" ]; then  # an update: keep the address the service already has
  APP_URL=$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)' 2>/dev/null || true)
fi
write_env "$APP_URL"
deploy_service
SERVICE_URL=$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')
if [ -z "$APP_URL" ]; then  # the first time: the address is only known now
  APP_URL=$SERVICE_URL
  note "Telling the service its own address ($APP_URL)"
  write_env "$APP_URL"
  deploy_service
fi
APP_URL=${APP_URL%/}

# Browsers upload recordings straight to the bucket, so it has to accept them from Boost's address.
ORIGINS=$(printf '%s\n' "$APP_URL" "$SERVICE_URL" "https://$SERVICE-$PROJECT_NUMBER.$REGION.run.app" \
  | awk '!seen[$0]++ { printf "%s\"%s\"", (n++ ? "," : ""), $0 }')
CORS_FILE=$(mktemp)
sed "s|\"ORIGINS\"|$ORIGINS|" deploy/storage-cors.json > "$CORS_FILE"
gcloud storage buckets update "gs://$BUCKET" --cors-file="$CORS_FILE" >/dev/null
rm -f "$CORS_FILE"

# ---------- 9. The worker for recordings ----------
say "Setting up the worker that turns recordings into notes"
gcloud run jobs deploy "$WORKER_JOB" --image="$IMAGE" --region="$REGION" --service-account="$SA" \
  --command=python,-m,boost.worker --args=jobs --tasks=1 --max-retries=0 --task-timeout=3h \
  --cpu=4 --memory=8Gi --execution-environment=gen2 \
  --env-vars-file="$ENV_FILE" ${SECRETS:+--set-secrets="$SECRETS"} --quiet >/dev/null
gcloud run jobs add-iam-policy-binding "$WORKER_JOB" --region="$REGION" --member="serviceAccount:$SA" \
  --role=roles/run.jobsExecutorWithOverrides >/dev/null

# ---------- 10. Reminders, clean-up and calendar sync every 5 minutes ----------
say "Scheduling reminders and calendar sync every 5 minutes"
JOBS_KEY_VALUE=$(gcloud secrets versions access latest --secret="$(secret_name JOBS_KEY)")
if gcloud scheduler jobs describe boost-jobs --location="$SCHEDULER_REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http boost-jobs --location="$SCHEDULER_REGION" --schedule="*/5 * * * *" \
    --uri="$APP_URL/api/jobs/run" --http-method=POST --update-headers="X-Jobs-Key=$JOBS_KEY_VALUE" \
    --attempt-deadline=300s >/dev/null
else
  gcloud scheduler jobs create http boost-jobs --location="$SCHEDULER_REGION" --schedule="*/5 * * * *" \
    --uri="$APP_URL/api/jobs/run" --http-method=POST --headers="X-Jobs-Key=$JOBS_KEY_VALUE" \
    --attempt-deadline=300s >/dev/null
fi

# ---------- Check ----------
say "Checking that Boost answers"
if curl -fsS "$APP_URL/api/health"; then echo; else note "No answer yet. Wait a minute and open $APP_URL/api/health"; fi

say "Done. Boost is at  $APP_URL"
cat <<EOF

    If this is the first time, two things in the Firebase console are still needed
    (deploy/README.md, step 6):
      - Authentication > Settings > Authorized domains: add  ${APP_URL#https://}
      - Authentication > Sign-in method: turn on Email/Password and Google
EOF
if [ -n "${GOOGLE_CLIENT_ID:-}" ]; then
  cat <<EOF

    Google Calendar: the OAuth client needs this redirect address:
      $APP_URL/api/connections/google/callback
EOF
fi
if [ -n "${MICROSOFT_CLIENT_ID:-}" ]; then
  cat <<EOF

    Outlook: the Microsoft app needs this redirect address:
      $APP_URL/api/connections/outlook/callback
EOF
fi
