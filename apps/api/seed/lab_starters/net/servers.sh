#!/bin/bash
# Start a small web server on web1 and web2.
for name in web1 web2; do
  mkdir -p "/tmp/$name" && echo "hello from $name" > "/tmp/$name/index.html"
  irep-net run "$name" sh -c "cd /tmp/$name && nohup python3 -m http.server 80 > /dev/null 2>&1 &"
done
