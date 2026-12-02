#!/usr/bin/env bash
# Post-deploy smoke check: health endpoint, HTTPS, and login page. Usage: deploy/check.sh https://quote.example.com
set -euo pipefail
URL="${1:?usage: check.sh https://your-domain}"
curl -fsS "$URL/api/health" && echo
curl -fsS -o /dev/null -w "login page %{http_code}, TLS %{ssl_verify_result} (0 = valid), %{time_total}s\n" "$URL/login"
