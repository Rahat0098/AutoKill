#!/bin/sh
# Ensure local backend (8787) and synthetic status server (8791) are up.
if ! curl -s --max-time 2 -o /dev/null http://127.0.0.1:8787/v1/health; then
  (cd /data/user/0/ai.antigem/files/home/projects/autopilot-clone/backend && setsid /bin/sh ./start.sh >> /data/user/0/ai.antigem/files/usr/tmp/opencode/start.log 2>&1 < /dev/null &)
  i=0; while [ $i -lt 15 ]; do curl -s --max-time 2 -o /dev/null http://127.0.0.1:8787/v1/health && break; sleep 1; i=$((i+1)); done
fi
if ! curl -s --max-time 2 -o /dev/null http://127.0.0.1:8791/200; then
  setsid python3 /data/user/0/ai.antigem/files/usr/tmp/opencode/http_status_srv.py >> /data/user/0/ai.antigem/files/usr/tmp/opencode/http_status_srv.log 2>&1 < /dev/null &
  i=0; while [ $i -lt 8 ]; do curl -s --max-time 1 -o /dev/null http://127.0.0.1:8791/200 && break; sleep 1; i=$((i+1)); done
fi
echo -n "8787="; curl -s --max-time 3 http://127.0.0.1:8787/v1/health; echo; echo -n "8791="; curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8791/200; echo

if ! python3 -c "import socket,sys;s=socket.socket();s.settimeout(1);sys.exit(0 if s.connect_ex(('127.0.0.1',18099))==0 else 1)"; then
  setsid node /data/user/0/ai.antigem/files/usr/tmp/opencode/auth_socks_real.cjs >> /data/user/0/ai.antigem/files/usr/tmp/opencode/auth_socks_real.out 2>&1 < /dev/null &
  i=0; while [ $i -lt 8 ]; do python3 -c "import socket,sys;s=socket.socket();s.settimeout(1);sys.exit(0 if s.connect_ex(('127.0.0.1',18099))==0 else 1)" && break; sleep 0.5; i=$((i+1)); done
fi
echo -n "18099="; python3 -c "import socket;s=socket.socket();s.settimeout(1);print('up' if s.connect_ex(('127.0.0.1',18099))==0 else 'down')"
