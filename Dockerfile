# Pulse website (multi-user). Build:  docker build -t pulse .
# Run:  docker run -p 8080:8080 -v pulse-data:/data -e PULSE_ORIGIN=https://your-domain.com pulse
FROM python:3.12-slim

# Time zones for market hours; everything else is the Python standard library.
RUN pip install --no-cache-dir tzdata

WORKDIR /app
COPY server.py accounts.py broker.py recurring.py feed.py ws.py world.py index.html welcome.html legal.html paper.js guide.js workspace.js world.js log_close.py ./

ENV PULSE_PUBLIC=1 \
    PULSE_HOST=0.0.0.0 \
    PORT=8080 \
    PULSE_DB=/data/pulse.db \
    PULSE_OUTLOOK_LOG=/data/outlook_log.json \
    PULSE_TRUST_PROXY=1 \
    PYTHONUNBUFFERED=1

# Accounts and saved data live on this volume; give it a persistent disk on your host.
VOLUME ["/data"]
EXPOSE 8080
CMD ["python", "server.py"]
