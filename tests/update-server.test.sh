#!/usr/bin/env bash
# Linux smoke test. All release files and Git remotes are local fixtures.
set -euo pipefail
[[ $EUID != 0 ]] || { echo "Run without root"; exit 1; }
script=${1:-scripts/update-server.sh}
test -s "$script"
export fixture
fixture=$(mktemp -d /tmp/ruspet-release-test.XXXXXXXX)
trap '[[ "$fixture" == /tmp/ruspet-release-test.???????? ]] && rm -rf -- "$fixture"' EXIT
export HOME="$fixture" GIT_CONFIG_NOSYSTEM=1
mkdir -p "$fixture/bin" "$fixture/app/dist/assets" "$fixture/app/node_modules/.bin" "$fixture/app/web"
sed -e 's/EUID == 0/EUID != 0/' -e "s|/run/lock/ruspet-update.lock|$fixture/update.lock|" \
 -e "s|^app=.*|app=$fixture/app|" -e "s|^repo=.*|repo=$fixture/repo|" "$script" > "$fixture/install"
cd "$fixture"
for name in systemctl systemd-run curl runuser; do ln -s stub "bin/$name"; done
cat > bin/stub <<'SH'
#!/usr/bin/env bash
set -eu
case "${0##*/}" in
 systemctl)
  case "$1" in
   show) if [[ $4 == User ]]; then echo ruspet; else echo "$fixture/app"; fi ;;
   start|stop) echo "$*" >> "$fixture/actions" ;;
  esac ;;
 systemd-run)
  if [[ "${*: -1}" == build ]]; then
   mkdir -p dist/assets
   cp web/index.html dist/index.html
   echo js > "dist/assets/index-$(cat web/index.html).js"
  fi ;;
 curl)
  if [[ "${*: -1}" == */api/health ]]; then echo '{}'
  elif [[ -e "$fixture/fail-once" ]]; then unlink "$fixture/fail-once"; exit 1
  else cat "$fixture/app/dist/index.html"; fi ;;
 runuser)
  test -s "${*: -1}/server/app.ts"
  echo validate >> "$fixture/actions"
  cat >/dev/null ;;
esac
SH
chmod +x bin/stub
export PATH="$fixture/bin:$PATH"
touch app/.env app/node_modules/.bin/{tsc,tsx,vite} actions
chmod +x app/node_modules/.bin/*
git init -q -b pilot/november-13 repo
git -C repo remote add origin "$fixture/repo"
cd repo
mkdir web server
touch package.json package-lock.json server/app.ts
cp package*.json ../app
commit() {
 echo "$1" > web/index.html
 git add .
 git -c user.name=test -c user.email=test@example.invalid commit -qm "$1"
}
commit aaaaaaaa
git rev-parse HEAD > ../app/.voice-tasks-release
cp web/index.html ../app/web
cp web/index.html ../app/dist
touch ../app/dist/assets/index-aaaaaaaa.js
commit bbbbbbbb
bash ../install --apply >/dev/null
test ! -s ../actions
test -e ../app/dist/assets/index-aaaaaaaa.js
test "$(cat ../app/dist/index.html)" = bbbbbbbb
previous=$(git rev-parse HEAD)
commit cccccccc
touch ../fail-once
if bash ../install --apply >/dev/null; then exit 1; fi
test -z "$(find ../app -maxdepth 1 -name '.deploy.*' -print -quit)"
test "$(cat ../app/.voice-tasks-release)" = "$previous"
test "$(cat ../app/dist/index.html)" = bbbbbbbb
test "$(cat ../app/web/index.html)" = bbbbbbbb
test ! -s ../actions
bash ../install --apply >/dev/null
test ! -e ../app/dist/assets/index-aaaaaaaa.js
test -e ../app/dist/assets/index-bbbbbbbb.js
test ! -s ../actions
echo changed > server/app.ts
commit dddddddd
bash ../install --apply >/dev/null
test "$(head -1 ../actions)" = validate
grep -qx 'stop ruspet.service' ../actions
grep -qx 'start ruspet.service' ../actions
test "$(cat ../app/dist/index.html)" = dddddddd
echo changed-again > server/app.ts
commit eeeeeeee
touch ../fail-once
if bash ../install --apply >/dev/null; then exit 1; fi
test -z "$(find ../app -maxdepth 1 -name '.deploy.*' -print -quit)"
test "$(cat ../app/dist/index.html)" = dddddddd
test "$(cat ../app/server/app.ts)" = changed
echo 'Release switch, lazy assets, rollback and restart order OK'
