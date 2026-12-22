#!/bin/sh
set -eu

TEMPLATE_PATH="${OMNIBOX_NGINX_TEMPLATE:-/etc/nginx/omnibox/default.conf.template}"
OUTPUT_PATH="${OMNIBOX_NGINX_OUTPUT:-/etc/nginx/conf.d/default.conf}"
HOSTS_PATH="${OMNIBOX_HOSTS_FILE:-/etc/hosts}"

upstream="${OLLAMA_UPSTREAM:-ollama:11434}"
upstream="${upstream#http://}"
upstream="${upstream%/}"

case "$upstream" in
  ""|*[!A-Za-z0-9._:\[\]-]*)
    echo "Invalid OLLAMA_UPSTREAM value: $upstream" >&2
    exit 1
    ;;
esac

case "$upstream" in
  \[*\]:*)
    host="${upstream%%]:*}"
    host="${host#\[}"
    port="${upstream##*]:}"
    ;;
  \[*\])
    host="${upstream#\[}"
    host="${host%\]}"
    port="11434"
    ;;
  *:*)
    host="${upstream%:*}"
    port="${upstream##*:}"
    case "$host" in
      *:*)
        echo "Bracket IPv6 hosts in OLLAMA_UPSTREAM (e.g. [::1]:11434): $upstream" >&2
        exit 1
        ;;
    esac
    ;;
  *)
    host="$upstream"
    port="11434"
    ;;
esac

case "$port" in
  ""|*[!0-9]*)
    echo "Invalid port in OLLAMA_UPSTREAM: $upstream" >&2
    exit 1
    ;;
esac

if [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; then
  echo "Out-of-range port in OLLAMA_UPSTREAM: $upstream" >&2
  exit 1
fi

listen_port="${OMNIBOX_LISTEN_PORT:-80}"
case "$listen_port" in
  ""|*[!0-9]*)
    echo "Invalid OMNIBOX_LISTEN_PORT value: $listen_port" >&2
    exit 1
    ;;
esac

if [ "$listen_port" -lt 1 ] || [ "$listen_port" -gt 65535 ]; then
  echo "Out-of-range OMNIBOX_LISTEN_PORT value: $listen_port" >&2
  exit 1
fi

case "$host" in
  ""|*[\[\]]*)
    echo "Invalid host in OLLAMA_UPSTREAM: $upstream" >&2
    exit 1
    ;;
esac

# NGINX's `resolver` directive queries DNS directly and does not read /etc/hosts.
# If the configured host is defined in /etc/hosts (such as host.docker.internal
# added via extra_hosts on native Linux Docker Engine), resolve it to its IP.
hosts_ip="$(awk -v target="$host" '
  /^[[:space:]]*#/ || NF < 2 { next }
  {
    for (i = 2; i <= NF; i++) {
      if (tolower($i) == tolower(target)) {
        print $1
        exit
      }
    }
  }
' "$HOSTS_PATH" 2>/dev/null || true)"

if [ -n "$hosts_ip" ]; then
  case "$hosts_ip" in
    *:*) upstream="[$hosts_ip]:$port" ;;
    *) upstream="$hosts_ip:$port" ;;
  esac
else
  case "$host" in
    *:*) upstream="[$host]:$port" ;;
    *) upstream="$host:$port" ;;
  esac
fi

export OLLAMA_UPSTREAM="$upstream"
export OMNIBOX_LISTEN_PORT="$listen_port"
# shellcheck disable=SC2016
envsubst '${OLLAMA_UPSTREAM} ${OMNIBOX_LISTEN_PORT}' < "$TEMPLATE_PATH" > "$OUTPUT_PATH"
